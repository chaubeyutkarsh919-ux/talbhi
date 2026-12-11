import React, { useEffect, useMemo, useState } from 'react';
import {
  collectionGroup,
  doc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Bike,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Package,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  confirmAdminMfa,
  disableAdminMfaApi,
  enrollAdminMfa,
  fetchAdminOverview,
  fetchAdminSecurityAudit,
  grantServerUserRole,
  logoutAdminSession,
  refreshFirebaseIdTokenClaims,
  revokeAllAdminSessionsApi,
  revokeFirebaseUserSessionApi,
  revokeSingleAdminSession,
  type ActiveAdminSessionItem,
  type AdminOverviewData,
  type SecurityAuditLogItem,
  type ServerRole,
} from '../lib/adminAuthClient';
import { queueDeliveryMessageInBatch } from '../lib/deliveryMessages';
import { isSafeImageUrl } from '../lib/imageUpload';
import {
  callInitiateRefund,
  formatPaymentStatusLabel,
  getPaymentStatusTone,
  subscribeOrderPaymentRecord,
} from '../lib/paymentClient';
import {
  saveAdminNote,
  subscribeAdminNote,
  syncOrderPatchToRtdb,
  syncUserToRtdb,
} from '../lib/rtdbSync';
import {
  CanonicalOrderStatus,
  formatDateTime,
  formatTimeShort,
  getStatusLabel,
  isTerminalStatus,
  normalizeOrderStatus,
  toMillis,
} from '../lib/orderStatus';
import { DeliveryChatPanel } from './DeliveryChatPanel';
import { ProofImage } from './ProofImage';
import { AdminPaymentsPanel } from './AdminPaymentsPanel';
import { AdminCatalogPricingPanel } from './AdminCatalogPricingPanel';
import type {
  DeliveryMessage,
  DeliveryProofRecord,
  OrderRecord,
  PaymentStatus,
  PaymentTransactionSummary,
  Product,
  SiteMessagingConfig,
  UserProfile,
  UserRole,
} from '../types/talbhi';

interface AdminDashboardProps {
  currentUser: UserProfile;
  products: Product[];
  allOrders: OrderRecord[];
  allUsers: UserProfile[];
  allProofs: DeliveryProofRecord[];
  adminDataError?: string | null;
  messagingConfig?: SiteMessagingConfig;
  onCatalogUpdated?: () => void;
  onRetryAdminDataSync?: () => Promise<void>;
  onAdminSessionEnded: () => void;
  onOpenSiteStudio?: () => void;
}

type AdminSection = 'orders' | 'payments' | 'catalog' | 'monitoring' | 'chats' | 'users' | 'security';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  products,
  allOrders,
  allUsers,
  allProofs,
  adminDataError,
  messagingConfig,
  onCatalogUpdated,
  onRetryAdminDataSync,
  onAdminSessionEnded,
  onOpenSiteStudio,
}) => {
  const [section, setSection] = useState<AdminSection>('orders');

  // Order Management filters
  const [orderSearch, setOrderSearch] = useState('');
  const [customerFilter, setCustomerFilter] = useState('all');
  const [partnerFilter, setPartnerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | CanonicalOrderStatus>('all');

  // Chat Monitoring state
  const [allMessages, setAllMessages] = useState<DeliveryMessage[]>([]);
  const [chatOrderFilter, setChatOrderFilter] = useState('');

  // Order detail modal & lightbox
  const [inspectOrderId, setInspectOrderId] = useState<string | null>(null);
  const [lightboxProof, setLightboxProof] = useState<{
    orderId: string;
    imageUrl: string;
    subtitle: string;
  } | null>(null);

  const [assigningOrderId, setAssigningOrderId] = useState<string | null>(null);
  const [updatingRoleUid, setUpdatingRoleUid] = useState<string | null>(null);
  const [revokingUserUid, setRevokingUserUid] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminStatusMsg, setAdminStatusMsg] = useState<string | null>(null);

  // Private Admin Notes (/adminNotes/{orderId} - isolated from customers & partners)
  const [adminNoteDraft, setAdminNoteDraft] = useState('');
  const [savingAdminNote, setSavingAdminNote] = useState(false);
  const [adminNoteSavedAt, setAdminNoteSavedAt] = useState<unknown>(null);

  // Live payment record & refund state for inspected order
  const [inspectedPayment, setInspectedPayment] = useState<{
    paymentStatus: PaymentStatus | null;
    paymentId: string | null;
    transaction: PaymentTransactionSummary | null;
  }>({ paymentStatus: null, paymentId: null, transaction: null });
  const [refundBusy, setRefundBusy] = useState(false);

  // Server-backed Security & Sessions state
  const [securityOverview, setSecurityOverview] = useState<AdminOverviewData | null>(null);
  const [activeSessions, setActiveSessions] = useState<ActiveAdminSessionItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLogItem[]>([]);
  const [securityApiUnavailable, setSecurityApiUnavailable] = useState(false);
  const [retryingDataSync, setRetryingDataSync] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [mfaSetup, setMfaSetup] = useState<{
    challengeId: string;
    secret: string;
    otpauthUri: string;
  } | null>(null);
  const [mfaConfirmCode, setMfaConfirmCode] = useState('');

  const refreshSecurityState = async () => {
    try {
      const [overview, sec] = await Promise.all([
        fetchAdminOverview(),
        fetchAdminSecurityAudit(),
      ]);
      setSecurityOverview(overview);
      setActiveSessions(sec.sessions);
      setAuditLogs(sec.auditLogs);
      setSecurityApiUnavailable(false);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 401 || status === 403) {
        onAdminSessionEnded();
        return;
      }
      if (status === 404) {
        setSecurityApiUnavailable(true);
        return;
      }
      setAdminError(err instanceof Error ? err.message : 'Unable to load security status.');
    }
  };

  useEffect(() => {
    void refreshSecurityState();
  }, []);

  useEffect(() => {
    const unsub = onSnapshot(
      collectionGroup(db, 'messages'),
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => d.data({ serverTimestamps: 'estimate' }) as DeliveryMessage
        );
        list.sort((a, b) => {
          const diff =
            toMillis(b.createdAt || b.created_at) - toMillis(a.createdAt || a.created_at);
          if (diff !== 0) return diff;
          return (b.messageId || '').localeCompare(a.messageId || '');
        });
        setAllMessages(list);
      },
      (err) => {
        if ((err as { code?: string })?.code === 'permission-denied') {
          setAllMessages([]);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'messages');
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!inspectOrderId) {
      setAdminNoteDraft('');
      setAdminNoteSavedAt(null);
      setInspectedPayment({ paymentStatus: null, paymentId: null, transaction: null });
      return;
    }
    const unsubNote = subscribeAdminNote(inspectOrderId, (noteDoc) => {
      setAdminNoteDraft(noteDoc?.note || '');
      setAdminNoteSavedAt(noteDoc?.updatedAt || null);
    });
    const unsubPayment = subscribeOrderPaymentRecord(inspectOrderId, setInspectedPayment);
    return () => {
      unsubNote();
      unsubPayment();
    };
  }, [inspectOrderId]);

  const deliveryPartners = useMemo(
    () => allUsers.filter((u) => u.role === 'delivery_partner'),
    [allUsers]
  );

  const usersById = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    allUsers.forEach((u) => {
      map[u.id] = u;
    });
    return map;
  }, [allUsers]);

  const orderStatsByUserId = useMemo(() => {
    const map: Record<string, { count: number; totalSpent: number }> = {};
    allOrders.forEach((o) => {
      const uid = o.customer_id || o.userId;
      if (!uid) return;
      if (!map[uid]) map[uid] = { count: 0, totalSpent: 0 };
      map[uid].count += 1;
      map[uid].totalSpent += Number(o.total || 0);
    });
    return map;
  }, [allOrders]);

  const proofsByOrderId = useMemo(() => {
    const map: Record<string, DeliveryProofRecord> = {};
    allProofs.forEach((p) => {
      map[p.order_id || p.id] = p;
    });
    return map;
  }, [allProofs]);

  const distinctCustomers = useMemo(() => {
    const map = new Map<string, string>();
    allOrders.forEach((o) => {
      const uid = o.customer_id || o.userId;
      const userObj = usersById[uid];
      map.set(uid, userObj?.name || o.customerName || uid);
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [allOrders, usersById]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return allOrders.filter((order) => {
      if (q && !order.orderId.toLowerCase().includes(q)) return false;
      const cid = order.customer_id || order.userId;
      if (customerFilter !== 'all' && cid !== customerFilter) return false;
      if (partnerFilter === 'unassigned' && order.delivery_partner_id) return false;
      if (
        partnerFilter !== 'all' &&
        partnerFilter !== 'unassigned' &&
        order.delivery_partner_id !== partnerFilter
      ) {
        return false;
      }
      if (statusFilter !== 'all' && normalizeOrderStatus(order.status) !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [allOrders, orderSearch, customerFilter, partnerFilter, statusFilter]);

  const inspectedOrder = useMemo(
    () => allOrders.find((o) => o.orderId === inspectOrderId) || null,
    [allOrders, inspectOrderId]
  );

  const monitoringStats = useMemo(() => {
    const total = allOrders.length;
    const delivered = allOrders.filter(
      (o) => normalizeOrderStatus(o.status) === 'delivered'
    ).length;
    const pending = allOrders.filter((o) => !isTerminalStatus(o.status)).length;
    const unassigned = allOrders.filter(
      (o) => !o.delivery_partner_id && !isTerminalStatus(o.status)
    ).length;
    return { total, delivered, pending, unassigned };
  }, [allOrders]);

  const filteredMessages = useMemo(() => {
    const q = chatOrderFilter.trim().toLowerCase();
    if (!q) return allMessages;
    return allMessages.filter((m) =>
      (m.orderId || m.order_id || '').toLowerCase().includes(q)
    );
  }, [allMessages, chatOrderFilter]);

  const handleAssignPartner = async (order: OrderRecord, partnerId: string) => {
    if (!partnerId) return;
    const partner = usersById[partnerId];
    if (!partner) return;

    setAdminError(null);
    setAssigningOrderId(order.orderId);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.orderId), {
        delivery_partner_id: partner.id,
        courierName: partner.name.slice(0, 60),
        courierVehicle: (partner.vehicleLabel || 'TALBHI Partner Fleet').slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      queueDeliveryMessageInBatch(batch, {
        order,
        senderUid: currentUser.id,
        senderRole: 'system',
        senderName: 'TALBHI Dispatch',
        deliveryPartnerId: partner.id,
        text: `Order assigned to delivery partner ${partner.name}.`,
      });
      await batch.commit();
      syncOrderPatchToRtdb(order.orderId, {
        delivery_partner_id: partner.id,
        courierName: partner.name.slice(0, 60),
        courierVehicle: (partner.vehicleLabel || 'TALBHI Partner Fleet').slice(0, 60),
      });
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to assign delivery partner.'
      );
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.orderId}`);
    } finally {
      setAssigningOrderId(null);
    }
  };

  const handleUpdateUserRole = async (targetUser: UserProfile, nextRole: UserRole) => {
    if (targetUser.role === nextRole) return;
    setAdminError(null);
    setAdminStatusMsg(null);
    setUpdatingRoleUid(targetUser.id);
    const serverRoleMap: Record<UserRole, ServerRole> = {
      admin: 'ADMIN',
      customer: 'CUSTOMER',
      delivery_partner: 'DELIVERY_PARTNER',
    };
    const nextVehicleLabel =
      nextRole === 'delivery_partner' && !targetUser.vehicleLabel
        ? 'EV Courier · KA-01'
        : targetUser.vehicleLabel || '';
    try {
      const grantRes = await grantServerUserRole(targetUser.id, serverRoleMap[nextRole]);
      await updateDoc(doc(db, 'users', targetUser.id), {
        role: nextRole,
        vehicleLabel: nextVehicleLabel,
        updatedAt: serverTimestamp(),
      });
      syncUserToRtdb({
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        role: nextRole,
        vehicleLabel: nextVehicleLabel,
      });
      if (targetUser.id === currentUser.id) {
        await refreshFirebaseIdTokenClaims();
      }
      setAdminStatusMsg(
        grantRes.claimsSynced
          ? `Role updated to ${nextRole} with Firebase Custom Claims synced.`
          : `Role updated to ${nextRole} (Custom Claims sync pending GCP IAM role on service account).`
      );
      await refreshSecurityState();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to update user role.');
      if ((err as { status?: number }).status === 401) {
        onAdminSessionEnded();
      }
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.id}`);
    } finally {
      setUpdatingRoleUid(null);
    }
  };

  const handleRevokeUserTokens = async (targetUser: UserProfile) => {
    setAdminError(null);
    setAdminStatusMsg(null);
    setRevokingUserUid(targetUser.id);
    try {
      const res = await revokeFirebaseUserSessionApi(targetUser.id);
      if (res.selfRevoked) {
        onAdminSessionEnded();
        return;
      }
      setAdminStatusMsg(
        `Revoked ${res.localSessionsRevoked} server session(s) for ${targetUser.email}${res.firebaseTokensRevoked ? ' + Firebase refresh tokens.' : '.'}`
      );
      await refreshSecurityState();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to revoke user tokens.');
    } finally {
      setRevokingUserUid(null);
    }
  };

  const handleSaveAdminNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedOrder) return;
    setAdminError(null);
    setSavingAdminNote(true);
    try {
      await saveAdminNote({
        orderId: inspectedOrder.orderId,
        note: adminNoteDraft,
        adminUid: currentUser.id,
        adminEmail: currentUser.email,
      });
      setAdminStatusMsg(`Private admin note saved for ${inspectedOrder.orderId}.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to save private admin note.');
    } finally {
      setSavingAdminNote(false);
    }
  };

  const handleInitiateOrderRefund = async () => {
    if (!inspectedOrder || !inspectedPayment.paymentId) return;
    setAdminError(null);
    setAdminStatusMsg(null);
    setRefundBusy(true);
    try {
      const res = await callInitiateRefund({
        paymentId: inspectedPayment.paymentId,
        orderId: inspectedOrder.orderId,
        reason: `Administrator refund for ${inspectedOrder.orderId}`,
      });
      setInspectedPayment({
        paymentStatus: res.status,
        paymentId: res.paymentId,
        transaction: res,
      });
      setAdminStatusMsg(
        `Refund ${res.refundId || ''} initiated for ${inspectedOrder.orderId} (${res.status}).`
      );
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to initiate Razorpay refund.');
    } finally {
      setRefundBusy(false);
    }
  };

  const handleLockAdminConsole = async () => {
    setSecurityBusy(true);
    try {
      await logoutAdminSession();
    } finally {
      setSecurityBusy(false);
      onAdminSessionEnded();
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setAdminError(null);
    setSecurityBusy(true);
    try {
      const res = await revokeSingleAdminSession(sessionId);
      if (res.selfRevoked) {
        onAdminSessionEnded();
        return;
      }
      await refreshSecurityState();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to revoke session.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleRevokeAllSessions = async () => {
    setAdminError(null);
    setSecurityBusy(true);
    try {
      await revokeAllAdminSessionsApi();
      onAdminSessionEnded();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to revoke sessions.');
      setSecurityBusy(false);
    }
  };

  const handleStartMfaEnrollment = async () => {
    setAdminError(null);
    setSecurityBusy(true);
    try {
      const data = await enrollAdminMfa();
      setMfaSetup(data);
      setMfaConfirmCode('');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to start MFA enrollment.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleConfirmMfaEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaSetup) return;
    setAdminError(null);
    setSecurityBusy(true);
    try {
      await confirmAdminMfa(mfaSetup.challengeId, mfaConfirmCode);
      setMfaSetup(null);
      setMfaConfirmCode('');
      await refreshSecurityState();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to verify MFA code.');
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleDisableMfa = async () => {
    setAdminError(null);
    setSecurityBusy(true);
    try {
      await disableAdminMfaApi();
      setMfaSetup(null);
      await refreshSecurityState();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Unable to disable MFA.');
    } finally {
      setSecurityBusy(false);
    }
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header + Admin Section Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
            Operations &amp; Compliance Console
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
            Administrator Dashboard
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
            Manage order assignments, verify proof-of-delivery photographs, and monitor delivery updates in read-only mode.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 self-start lg:self-auto">
          {(
            [
              { id: 'orders', label: 'Order Management', icon: Package },
              { id: 'payments', label: 'Payments & Bank QR', icon: QrCode },
              { id: 'catalog', label: 'Catalog & Pricing', icon: Tag },
              { id: 'monitoring', label: 'Delivery Monitoring', icon: Camera },
              { id: 'chats', label: 'Chat Monitoring', icon: MessageSquare },
              { id: 'users', label: 'Users & Roles', icon: Users },
              { id: 'security', label: 'Security & Sessions', icon: Lock },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  if (item.id === 'security') void refreshSecurityState();
                }}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
          {onOpenSiteStudio && (
            <button
              type="button"
              onClick={onOpenSiteStudio}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <span>Site &amp; Texting Studio</span>
            </button>
          )}
          <button
            type="button"
            disabled={securityBusy}
            onClick={() => void handleLockAdminConsole()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </div>

      {adminDataError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>{adminDataError}</span>
          {onRetryAdminDataSync && (
            <button
              type="button"
              disabled={retryingDataSync}
              onClick={async () => {
                setRetryingDataSync(true);
                try {
                  await onRetryAdminDataSync();
                  await refreshSecurityState();
                } finally {
                  setRetryingDataSync(false);
                }
              }}
              className="min-h-[34px] px-3.5 py-1.5 rounded-lg bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 font-semibold whitespace-nowrap disabled:opacity-50 shrink-0"
            >
              {retryingDataSync ? 'Refreshing...' : 'Refresh Access & Retry'}
            </button>
          )}
        </div>
      )}

      {adminError && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
          {adminError}
        </div>
      )}

      {adminStatusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-800 dark:text-emerald-300">
          {adminStatusMsg}
        </div>
      )}

      {/* SECTION 1: ORDER MANAGEMENT */}
      {section === 'orders' && (
        <div className="space-y-4">
          {/* Search & Multi-Filter Bar */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="relative block">
              <span className="sr-only">Search by Order ID</span>
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Search Order ID (e.g. TB-...)"
                className="w-full min-h-[42px] pl-9 pr-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
              />
            </label>

            <select
              aria-label="Filter by customer"
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
            >
              <option value="all">All Customers</option>
              {distinctCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by delivery partner"
              value={partnerFilter}
              onChange={(e) => setPartnerFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
            >
              <option value="all">All Delivery Partners</option>
              <option value="unassigned">Unassigned Orders</option>
              {deliveryPartners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by delivery status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | CanonicalOrderStatus)
              }
              className="w-full min-h-[42px] px-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
            >
              <option value="all">All Statuses</option>
              <option value="confirmed">Confirmed</option>
              <option value="processing">Processing</option>
              <option value="out_for_delivery">Out for Delivery</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          {deliveryPartners.length === 0 && (
            <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>
                No accounts have the <strong>Delivery Partner</strong> role yet. Promote a user (or your test account) in <strong>Users &amp; Roles</strong> to assign deliveries.
              </span>
              <button
                type="button"
                onClick={() => setSection('users')}
                className="font-semibold underline text-left sm:text-right shrink-0"
              >
                Open Users &amp; Roles →
              </button>
            </div>
          )}

          {/* Orders Table */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900/70 text-stone-500 dark:text-stone-400">
                    <th className="py-3.5 px-4 font-semibold">Order ID</th>
                    <th className="py-3.5 px-4 font-semibold">Customer</th>
                    <th className="py-3.5 px-4 font-semibold">Products &amp; Qty</th>
                    <th className="py-3.5 px-4 font-semibold">Total</th>
                    <th className="py-3.5 px-4 font-semibold">Delivery Partner</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 font-semibold text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 dark:divide-stone-800">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 text-center text-stone-500 dark:text-stone-400"
                      >
                        No orders match your current search or filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredOrders.map((order) => {
                      const norm = normalizeOrderStatus(order.status);
                      const terminal = isTerminalStatus(order.status);
                      return (
                        <tr
                          key={order.orderId}
                          className="hover:bg-stone-50/70 dark:hover:bg-stone-900/40"
                        >
                          <td className="py-3.5 px-4 align-top">
                            <p className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                              {order.orderId}
                            </p>
                            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
                              {formatDateTime(order.createdAt)}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 align-top max-w-[240px]">
                            {(() => {
                              const cid = order.customer_id || order.userId;
                              const account = usersById[cid];
                              return (
                                <div className="space-y-0.5">
                                  <p className="font-medium text-stone-900 dark:text-stone-100">
                                    {order.customerName}
                                  </p>
                                  <p className="text-[11px] text-stone-600 dark:text-stone-300">
                                    {order.receiverPhone}
                                  </p>
                                  {account?.email && (
                                    <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                                      {account.email}
                                    </p>
                                  )}
                                  {order.deliveryAddress && (
                                    <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                                      {order.addressLabel ? `${order.addressLabel}: ` : ''}
                                      {order.deliveryAddress}
                                    </p>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          <td className="py-3.5 px-4 align-top max-w-[240px]">
                            <ul className="space-y-0.5 text-stone-700 dark:text-stone-300">
                              {order.items.map((item) => (
                                <li key={item.productId} className="truncate">
                                  <span className="font-mono font-semibold">
                                    {item.quantity}×
                                  </span>{' '}
                                  {item.name}
                                </li>
                              ))}
                            </ul>
                          </td>

                          <td className="py-3.5 px-4 align-top font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                            ₹{order.total.toFixed(2)}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            {terminal ? (
                              <span className="text-stone-700 dark:text-stone-300 font-medium">
                                {order.delivery_partner_id
                                  ? order.courierName
                                  : 'Unassigned'}
                              </span>
                            ) : (
                              <select
                                aria-label={`Assign delivery partner for ${order.orderId}`}
                                disabled={
                                  assigningOrderId === order.orderId ||
                                  deliveryPartners.length === 0
                                }
                                value={order.delivery_partner_id || ''}
                                onChange={(e) =>
                                  void handleAssignPartner(order, e.target.value)
                                }
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100 text-xs disabled:opacity-50"
                              >
                                <option value="">Assign Partner...</option>
                                {deliveryPartners.map((partner) => (
                                  <option key={partner.id} value={partner.id}>
                                    {partner.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>

                          <td className="py-3.5 px-4 align-top">
                            <span
                              className={`font-semibold ${
                                norm === 'delivered'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : norm === 'cancelled'
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-amber-800 dark:text-amber-400'
                              }`}
                            >
                              {getStatusLabel(order.status)}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 align-top text-right">
                            <button
                              type="button"
                              onClick={() => setInspectOrderId(order.orderId)}
                              className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 font-medium transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Inspect</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: DELIVERY MONITORING & PROOF GALLERY */}
      {section === 'monitoring' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">Total Orders</p>
              <p className="text-2xl font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums mt-1">
                {monitoringStats.total}
              </p>
            </div>
            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Pending / In Progress
              </p>
              <p className="text-2xl font-mono font-semibold text-amber-800 dark:text-amber-400 tabular-nums mt-1">
                {monitoringStats.pending}
              </p>
            </div>
            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Completed Deliveries
              </p>
              <p className="text-2xl font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
                {monitoringStats.delivered}
              </p>
            </div>
            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Awaiting Partner
              </p>
              <p className="text-2xl font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums mt-1">
                {monitoringStats.unassigned}
              </p>
            </div>
          </div>

          {/* Delivery Progress & Timestamps Table */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Live Partner Progress &amp; Timestamps
              </h2>
            </div>
            <div className="divide-y divide-stone-200 dark:divide-stone-800">
              {allOrders.map((order) => {
                const norm = normalizeOrderStatus(order.status);
                const proof = proofsByOrderId[order.orderId];
                const rawImg = proof?.image_url || order.proof_image_url || '';
                const imgUrl = isSafeImageUrl(rawImg) ? rawImg : '';

                return (
                  <div
                    key={order.orderId}
                    className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                          {order.orderId}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            norm === 'delivered'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-800 dark:text-amber-400'
                          }`}
                        >
                          {getStatusLabel(order.status)} ({order.progressPct}%)
                        </span>
                        {order.reached_location && norm !== 'delivered' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              At Location
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-stone-700 dark:text-stone-300">
                        Partner:{' '}
                        <span className="font-medium">
                          {order.delivery_partner_id
                            ? order.courierName
                            : 'Unassigned'}
                        </span>{' '}
                        → Customer:{' '}
                        <span className="font-medium">{order.customerName}</span>
                      </p>
                      <p className="text-stone-500 dark:text-stone-400 tabular-nums">
                        Created: {formatDateTime(order.createdAt)} · Delivered:{' '}
                        {order.delivered_at
                          ? formatDateTime(order.delivered_at)
                          : 'Pending'}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {imgUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxProof({
                              orderId: order.orderId,
                              imageUrl: imgUrl,
                              subtitle: `Uploaded by ${order.courierName} · ${formatDateTime(
                                proof?.uploaded_at || order.proof_uploaded_at
                              )}`,
                            })
                          }
                          className="inline-flex items-center gap-2 p-1.5 pr-3 rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-900"
                        >
                          <ProofImage
                            src={imgUrl}
                            orderId={order.orderId}
                            alt={`Proof ${order.orderId}`}
                            className="w-10 h-10 rounded-lg object-cover"
                          />
                          <span className="font-medium text-stone-800 dark:text-stone-200">
                            View Proof
                          </span>
                        </button>
                      ) : (
                        <span className="text-stone-400 dark:text-stone-500 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          <span>No photo yet</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setInspectOrderId(order.orderId)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 font-medium"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Delivery Proof Photo Gallery */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
              Uploaded Delivery Confirmation Photographs
            </h2>
            {allProofs.length === 0 ? (
              <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center text-sm text-stone-500 dark:text-stone-400">
                No proof-of-delivery photographs have been uploaded yet.
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {allProofs.map((proof) => {
                  const order = allOrders.find((o) => o.orderId === proof.order_id);
                  if (!isSafeImageUrl(proof.image_url)) return null;
                  return (
                    <button
                      key={proof.id}
                      type="button"
                      onClick={() =>
                        setLightboxProof({
                          orderId: proof.order_id,
                          imageUrl: proof.image_url,
                          subtitle: `Customer: ${order?.customerName || proof.customer_id} · Uploaded ${formatDateTime(proof.uploaded_at)}`,
                        })
                      }
                      className="text-left bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden hover:border-amber-600/60 transition-colors"
                    >
                      <ProofImage
                        src={proof.image_url}
                        orderId={proof.order_id}
                        alt={`Proof of delivery for ${proof.order_id}`}
                        className="w-full h-44 object-cover bg-stone-100 dark:bg-stone-900"
                      />
                      <div className="p-3.5 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                            {proof.order_id}
                          </span>
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Verified</span>
                          </span>
                        </div>
                        <p className="text-stone-600 dark:text-stone-400 truncate">
                          Partner: {order?.courierName || proof.delivery_partner_id}
                        </p>
                        <p className="text-stone-500 dark:text-stone-500 tabular-nums">
                          {formatDateTime(proof.uploaded_at)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 3: READ-ONLY CHAT MONITORING */}
      {section === 'chats' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="relative flex-1 max-w-md block">
              <span className="sr-only">Filter conversations by Order ID</span>
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={chatOrderFilter}
                onChange={(e) => setChatOrderFilter(e.target.value)}
                placeholder="Filter chat logs by Order ID..."
                className="w-full min-h-[42px] pl-9 pr-3 text-xs bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
              />
            </label>

            <span className="text-xs text-stone-500 dark:text-stone-400 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <span>Strict Read-Only Audit Stream ({filteredMessages.length} messages)</span>
            </span>
          </div>

          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl divide-y divide-stone-200 dark:divide-stone-800 overflow-hidden">
            {filteredMessages.length === 0 ? (
              <div className="p-10 text-center text-sm text-stone-500 dark:text-stone-400">
                No delivery messages match this Order ID filter.
              </div>
            ) : (
              filteredMessages.map((msg) => {
                const oid = msg.orderId || msg.order_id || '';
                const order = allOrders.find((o) => o.orderId === oid);
                return (
                  <div
                    key={`${oid}_${msg.messageId}`}
                    className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap text-stone-500 dark:text-stone-400">
                        <button
                          type="button"
                          onClick={() => setInspectOrderId(oid)}
                          className="font-mono font-semibold text-amber-800 dark:text-amber-400 hover:underline"
                        >
                          {oid}
                        </button>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-stone-900 dark:text-stone-100">
                          {msg.senderName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {(msg.senderRole || msg.sender_role) === 'system'
                            ? 'Automatic Milestone'
                            : 'Delivery Partner'}
                        </span>
                        {order && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Customer: {order.customerName}</span>
                          </>
                        )}
                      </div>
                      <p className="text-sm text-stone-800 dark:text-stone-200 break-words">
                        {msg.body || msg.message}
                      </p>
                    </div>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums shrink-0">
                      {formatTimeShort(msg.createdAt || msg.created_at)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* SECTION 4: USERS & ROLES MANAGEMENT */}
      {section === 'users' && (
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                User Accounts &amp; Role Assignment
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                Assign Customer, Delivery Partner, or Administrator permissions enforced server-side in Firestore rules.
              </p>
            </div>
            <span className="text-xs font-mono text-stone-500 dark:text-stone-400 tabular-nums">
              {allUsers.length} users
            </span>
          </div>

          <div className="divide-y divide-stone-200 dark:divide-stone-800">
            {allUsers.map((u) => {
              const userOrders = orderStatsByUserId[u.id] || { count: 0, totalSpent: 0 };
              return (
              <div
                key={u.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {u.name}
                    {u.id === currentUser.id ? ' (You)' : ''}
                  </p>
                  <p className="text-stone-500 dark:text-stone-400 truncate">
                    {u.email} · UID: <span className="font-mono">{u.id.slice(0, 10)}…</span> ·{' '}
                    <span className="font-mono tabular-nums">
                      {userOrders.count} {userOrders.count === 1 ? 'order' : 'orders'} (₹
                      {userOrders.totalSpent.toFixed(0)})
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {u.role === 'delivery_partner' && (
                    <span className="inline-flex items-center gap-1 text-stone-500 dark:text-stone-400 mr-1">
                      <Bike className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                      <span>{u.vehicleLabel || 'Fleet Rider'}</span>
                    </span>
                  )}
                  <select
                    aria-label={`Role for ${u.email}`}
                    disabled={updatingRoleUid === u.id}
                    value={u.role}
                    onChange={(e) =>
                      void handleUpdateUserRole(u, e.target.value as UserRole)
                    }
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 text-stone-900 dark:text-stone-100 font-medium"
                  >
                    <option value="customer">Customer</option>
                    <option value="delivery_partner">Delivery Partner</option>
                    <option value="admin">Administrator</option>
                  </select>
                  <button
                    type="button"
                    disabled={revokingUserUid === u.id}
                    onClick={() => void handleRevokeUserTokens(u)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-semibold disabled:opacity-50 whitespace-nowrap"
                  >
                    {revokingUserUid === u.id ? 'Revoking...' : 'Revoke Tokens'}
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 2: PAYMENTS, BANK ACCOUNT QR CONFIG & RECONCILIATION */}
      {section === 'payments' && <AdminPaymentsPanel usersById={usersById} />}

      {/* SECTION 3: CATALOG & LIVE CUSTOMER PRICING */}
      {section === 'catalog' && (
        <AdminCatalogPricingPanel
          products={products}
          onCatalogUpdated={onCatalogUpdated}
          onOpenSiteStudio={onOpenSiteStudio}
        />
      )}

      {/* SECTION 5: SECURITY, SESSIONS & TOTP MFA */}
      {section === 'security' && (
        <div className="space-y-6">
          {securityApiUnavailable && (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200">
              Backend session &amp; TOTP MFA APIs (`/api/admin/*`) are unavailable on this host. Run the app with the Node server (`npm run dev` / `npm start`) to manage server sessions and MFA.
            </div>
          )}
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Session Transport
              </p>
              <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 mt-1">
                HttpOnly · Secure · SameSite=None
              </p>
              <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-1">
                Expires{' '}
                {securityOverview?.currentSession?.expiresAt
                  ? new Date(securityOverview.currentSession.expiresAt).toLocaleTimeString()
                  : 'Soon'}
              </p>
            </div>

            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Active Admin Sessions
              </p>
              <p className="text-2xl font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums mt-1">
                {activeSessions.length}
              </p>
            </div>

            <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-4">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Multi-Factor Auth (TOTP)
              </p>
              <p
                className={`text-sm font-semibold mt-1 ${
                  securityOverview?.mfaEnabled
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-800 dark:text-amber-400'
                }`}
              >
                {securityOverview?.mfaEnabled ? 'Enabled (6-Digit TOTP)' : 'Optional · Not Enrolled'}
              </p>
            </div>
          </div>

          {/* Optional TOTP MFA Configuration */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  <span>Administrator Multi-Factor Authentication (TOTP)</span>
                </h2>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                  Require a 6-digit authenticator code during Administrator sign-in.
                </p>
              </div>

              {securityOverview?.mfaEnabled ? (
                <button
                  type="button"
                  disabled={securityBusy}
                  onClick={() => void handleDisableMfa()}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                >
                  Disable MFA
                </button>
              ) : (
                !mfaSetup && (
                  <button
                    type="button"
                    disabled={securityBusy}
                    onClick={() => void handleStartMfaEnrollment()}
                    className="min-h-[38px] px-4 py-1.5 rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 text-xs font-semibold"
                  >
                    Enable TOTP MFA
                  </button>
                )
              )}
            </div>

            {mfaSetup && (
              <form
                onSubmit={(e) => void handleConfirmMfaEnrollment(e)}
                className="p-4 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-3"
              >
                <p className="text-xs text-stone-700 dark:text-stone-300">
                  Add this key to Google Authenticator, 1Password, or Authy, then enter the generated 6-digit code to activate MFA:
                </p>
                <div className="p-3 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 font-mono text-xs break-all text-stone-900 dark:text-stone-100">
                  Secret Key: <strong>{mfaSetup.secret}</strong>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={mfaConfirmCode}
                    onChange={(e) =>
                      setMfaConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="Enter 6-digit code"
                    className="flex-1 min-h-[42px] px-3.5 text-sm font-mono bg-white dark:bg-stone-950 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100"
                  />
                  <button
                    type="submit"
                    disabled={securityBusy || mfaConfirmCode.length !== 6}
                    className="min-h-[42px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    Confirm &amp; Activate MFA
                  </button>
                  <button
                    type="button"
                    onClick={() => setMfaSetup(null)}
                    className="min-h-[42px] px-4 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-600 dark:text-stone-300"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Active Sessions & Revocation */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  <span>Active Administrator Sessions</span>
                </h2>
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                  Revoking a session invalidates its HttpOnly cookie immediately on the server.
                </p>
              </div>
              <button
                type="button"
                disabled={securityBusy}
                onClick={() => void handleRevokeAllSessions()}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-red-700 text-white hover:bg-red-800 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                Revoke All Admin Sessions
              </button>
            </div>

            <div className="divide-y divide-stone-200 dark:divide-stone-800">
              {activeSessions.map((sess) => (
                <div
                  key={sess.sessionId}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-stone-900 dark:text-stone-100">
                      {sess.email} {sess.isCurrent ? '(Current Session)' : ''}
                    </p>
                    <p className="text-stone-500 dark:text-stone-400 truncate">
                      Session #{sess.publicId} · IP {sess.ipMasked} ·{' '}
                      {sess.mfaVerified ? 'MFA Verified' : 'Password Session'}
                    </p>
                    <p className="text-stone-400 dark:text-stone-500 tabular-nums">
                      Issued {new Date(sess.createdAt).toLocaleString()} · Expires{' '}
                      {new Date(sess.expiresAt).toLocaleTimeString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={securityBusy}
                    onClick={() => void handleRevokeSession(sess.sessionId)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-semibold shrink-0"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Security Audit Stream */}
          <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                <span>Server Authentication &amp; Access Audit Log</span>
              </h2>
            </div>
            <div className="divide-y divide-stone-200 dark:divide-stone-800 max-h-[320px] overflow-y-auto">
              {auditLogs.length === 0 ? (
                <div className="p-6 text-center text-xs text-stone-500 dark:text-stone-400">
                  No security events recorded yet.
                </div>
              ) : (
                auditLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                          {entry.event}
                        </span>
                        <span
                          className={`font-semibold ${
                            entry.outcome === 'SUCCESS'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {entry.outcome}
                        </span>
                        <span className="text-stone-500 dark:text-stone-400">
                          {entry.actorEmail} ({entry.role})
                        </span>
                      </div>
                      <p className="text-stone-600 dark:text-stone-400 truncate">
                        {entry.detail}
                      </p>
                    </div>
                    <span className="text-[11px] text-stone-400 tabular-nums shrink-0">
                      {new Date(entry.timestamp).toLocaleTimeString()} · {entry.ipMasked}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* CUSTOMER ORDER DETAILS MODAL */}
      {inspectedOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Order details for ${inspectedOrder.orderId}`}
          onClick={() => setInspectOrderId(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 px-6 py-4 bg-white/95 dark:bg-[#1A1918]/95 backdrop-blur-md border-b border-stone-200 dark:border-stone-800 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-stone-500 dark:text-stone-400">
                  Customer Order Details · {inspectedOrder.orderId}
                </p>
                <h2 className="text-lg font-semibold text-stone-900 dark:text-stone-100">
                  {inspectedOrder.customerName} · {getStatusLabel(inspectedOrder.status)}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInspectOrderId(null)}
                aria-label="Close order details"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6 text-sm">
              <div className="grid sm:grid-cols-2 gap-4">
                {(() => {
                  const cid = inspectedOrder.customer_id || inspectedOrder.userId;
                  const account = usersById[cid];
                  return (
                    <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1.5 text-xs">
                      <p className="font-semibold text-stone-900 dark:text-stone-100">
                        Customer &amp; Delivery Address
                      </p>
                      <p className="text-stone-900 dark:text-stone-100 font-medium">
                        {inspectedOrder.customerName} ({inspectedOrder.receiverPhone})
                      </p>
                      {account && (
                        <p className="text-stone-600 dark:text-stone-300">
                          Account: {account.name} · {account.email}
                        </p>
                      )}
                      <p className="text-stone-500 dark:text-stone-400 font-mono">
                        Customer UID: {cid}
                      </p>
                      <p className="text-stone-600 dark:text-stone-400 pt-1">
                        {inspectedOrder.addressLabel ? `[${inspectedOrder.addressLabel}] ` : ''}
                        {inspectedOrder.houseFlatNo}
                        {inspectedOrder.floor ? `, ${inspectedOrder.floor}` : ''} ·{' '}
                        {inspectedOrder.deliveryAddress}
                      </p>
                      {inspectedOrder.landmark && (
                        <p className="text-stone-600 dark:text-stone-400">
                          Landmark: {inspectedOrder.landmark}
                        </p>
                      )}
                      {inspectedOrder.deliveryInstructions && (
                        <p className="text-amber-800 dark:text-amber-400">
                          Instructions: {inspectedOrder.deliveryInstructions}
                        </p>
                      )}
                    </div>
                  );
                })()}

                <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-1.5 text-xs">
                  <p className="font-semibold text-stone-900 dark:text-stone-100">
                    Delivery Partner, Payment &amp; Timeline
                  </p>
                  <p className="text-stone-800 dark:text-stone-200">
                    Partner:{' '}
                    {inspectedOrder.delivery_partner_id
                      ? `${inspectedOrder.courierName} (${inspectedOrder.courierVehicle})`
                      : 'Pending Assignment'}
                  </p>
                  <p className="text-stone-600 dark:text-stone-300">
                    Payment:{' '}
                    {inspectedOrder.paymentMethod === 'upi_qr'
                      ? 'Bank Account / UPI QR'
                      : inspectedOrder.paymentMethod === 'upi_instant'
                        ? 'UPI Instant'
                        : inspectedOrder.paymentMethod === 'card'
                          ? 'Card'
                          : 'Online Payment'}{' '}
                    · Handoff PIN:{' '}
                    <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                      {inspectedOrder.deliveryPin}
                    </span>
                  </p>
                  <p className="text-stone-600 dark:text-stone-400">
                    Placed: {formatDateTime(inspectedOrder.createdAt)}
                  </p>
                  <p className="text-stone-600 dark:text-stone-400">
                    Delivered:{' '}
                    {inspectedOrder.delivered_at
                      ? formatDateTime(inspectedOrder.delivered_at)
                      : 'Pending'}
                  </p>
                  {(inspectedPayment.paymentStatus || inspectedPayment.transaction) && (
                    <div className="pt-2 mt-2 border-t border-stone-200 dark:border-stone-800 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-stone-800 dark:text-stone-200">
                          Gateway Status
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusTone(
                            inspectedPayment.paymentStatus
                          )}`}
                        >
                          {formatPaymentStatusLabel(inspectedPayment.paymentStatus)}
                        </span>
                      </div>
                      {inspectedPayment.transaction?.paymentId && (
                        <p className="font-mono text-[11px] text-stone-500 dark:text-stone-400 truncate">
                          Tx: {inspectedPayment.transaction.paymentId}
                        </p>
                      )}
                      {inspectedPayment.transaction?.transactionReference && (
                        <p className="font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300 truncate">
                          UPI UTR: {inspectedPayment.transaction.transactionReference}
                        </p>
                      )}
                      {inspectedPayment.transaction?.razorpayPaymentId && (
                        <p className="font-mono text-[11px] text-stone-500 dark:text-stone-400 truncate">
                          Razorpay: {inspectedPayment.transaction.razorpayPaymentId}
                        </p>
                      )}
                      {inspectedPayment.transaction?.refundId && (
                        <p className="font-mono text-[11px] text-stone-600 dark:text-stone-300 truncate">
                          Refund ID: {inspectedPayment.transaction.refundId}
                        </p>
                      )}
                      {inspectedOrder.paymentMethod === 'upi_qr' && (
                        <button
                          type="button"
                          onClick={() => {
                            setInspectOrderId(null);
                            setSection('payments');
                          }}
                          className="mt-1 min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 font-semibold"
                        >
                          Open Payments &amp; Bank QR Reconciliation
                        </button>
                      )}
                      {inspectedPayment.paymentStatus === 'PAID' &&
                        inspectedPayment.transaction?.razorpayPaymentId && (
                          <button
                            type="button"
                            disabled={refundBusy}
                            onClick={() => void handleInitiateOrderRefund()}
                            className="mt-1 min-h-[34px] px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 font-semibold disabled:opacity-50"
                          >
                            {refundBusy ? 'Initiating Refund...' : 'Initiate Razorpay Refund'}
                          </button>
                        )}
                    </div>
                  )}
                </div>
              </div>

              {/* Products Ordered */}
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Products Ordered &amp; Order Total
                </h3>
                <div className="border border-stone-200 dark:border-stone-800 rounded-xl divide-y divide-stone-200 dark:divide-stone-800">
                  {inspectedOrder.items.map((item) => (
                    <div
                      key={item.productId}
                      className="px-4 py-2.5 flex items-center justify-between text-xs"
                    >
                      <span className="font-medium text-stone-900 dark:text-stone-100">
                        {item.name} (Qty {item.quantity} × ₹{item.unitPrice})
                      </span>
                      <span className="font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                        ₹{(item.quantity * item.unitPrice).toFixed(2)}
                      </span>
                    </div>
                  ))}
                  <div className="px-4 py-2.5 bg-stone-50/60 dark:bg-stone-900/50 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600 dark:text-stone-400 tabular-nums">
                    <span>Subtotal: ₹{Number(inspectedOrder.subtotal || 0).toFixed(2)}</span>
                    <span>Delivery: ₹{Number(inspectedOrder.deliveryFee || 0).toFixed(2)}</span>
                    <span>Excise Tax: ₹{Number(inspectedOrder.exciseTax || 0).toFixed(2)}</span>
                  </div>
                  <div className="px-4 py-3 bg-stone-50 dark:bg-stone-900 flex items-center justify-between text-sm font-semibold text-stone-900 dark:text-stone-100">
                    <span>Total Order Value</span>
                    <span className="font-mono tabular-nums">
                      ₹{inspectedOrder.total.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Delivery Confirmation Image */}
              {(() => {
                const rawUrl =
                  proofsByOrderId[inspectedOrder.orderId]?.image_url ||
                  inspectedOrder.proof_image_url ||
                  '';
                if (!isSafeImageUrl(rawUrl)) return null;
                return (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                      Delivery Confirmation Image
                    </h3>
                    <ProofImage
                      src={rawUrl}
                      orderId={inspectedOrder.orderId}
                      alt={`Delivery proof for ${inspectedOrder.orderId}`}
                      className="w-full max-h-64 object-cover rounded-xl border border-stone-200 dark:border-stone-800"
                    />
                  </div>
                );
              })()}

              {/* Private Admin-Only Order Notes (/adminNotes/{orderId}) */}
              <form
                onSubmit={(e) => void handleSaveAdminNote(e)}
                className="p-4 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                    <span>Private Administrator Notes (Hidden from Customer &amp; Partner)</span>
                  </p>
                  {Boolean(adminNoteSavedAt) && (
                    <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                      Saved {formatDateTime(adminNoteSavedAt)}
                    </span>
                  )}
                </div>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={adminNoteDraft}
                  onChange={(e) => setAdminNoteDraft(e.target.value)}
                  placeholder="Internal dispatch notes, escalation status, or fraud verification remarks..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-stone-950 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 focus:outline-none focus:border-amber-700"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingAdminNote}
                    className="min-h-[36px] px-4 py-1.5 rounded-xl bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 text-xs font-semibold disabled:opacity-50"
                  >
                    {savingAdminNote ? 'Saving Note...' : 'Save Private Note'}
                  </button>
                </div>
              </form>

              {/* Admin Read-Only Chat History */}
              <DeliveryChatPanel
                order={inspectedOrder}
                currentUserUid={currentUser.id}
                viewerRole="admin"
                messagingConfig={messagingConfig}
              />
            </div>
          </div>
        </div>
      )}

      {/* Proof Lightbox */}
      {lightboxProof && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxProof(null)}
        >
          <div
            className="max-w-2xl w-full bg-white dark:bg-[#1A1918] rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Delivery Proof · {lightboxProof.orderId}
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  {lightboxProof.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxProof(null)}
                aria-label="Close proof photo"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ProofImage
              src={lightboxProof.imageUrl}
              orderId={lightboxProof.orderId}
              alt={`Proof for ${lightboxProof.orderId}`}
              className="w-full max-h-[75vh] object-contain bg-stone-950"
            />
          </div>
        </div>
      )}
    </section>
  );
};
