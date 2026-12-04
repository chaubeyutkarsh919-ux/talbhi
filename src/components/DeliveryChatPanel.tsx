import React, { useEffect, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Bike, Eye, Lock, MessageSquare, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { createDeliveryMessage } from '../lib/deliveryMessages';
import { formatTimeShort, isTerminalStatus, toMillis } from '../lib/orderStatus';
import { DEFAULT_PREDEFINED_MESSAGES, DEFAULT_SITE_MESSAGING_CONFIG } from '../lib/siteConfig';
import type { DeliveryMessage, OrderRecord, SiteMessagingConfig, UserRole } from '../types/talbhi';

interface DeliveryChatPanelProps {
  order: OrderRecord;
  currentUserUid: string | null;
  viewerRole: UserRole;
  partnerDisplayName?: string;
  messagingConfig?: SiteMessagingConfig;
}

export const DeliveryChatPanel: React.FC<DeliveryChatPanelProps> = ({
  order,
  currentUserUid,
  viewerRole,
  partnerDisplayName,
  messagingConfig,
}) => {
  const activeConfig = messagingConfig || DEFAULT_SITE_MESSAGING_CONFIG;
  const predefinedMessages =
    activeConfig.predefinedMessages && activeConfig.predefinedMessages.length > 0
      ? activeConfig.predefinedMessages
      : DEFAULT_PREDEFINED_MESSAGES;
  const [messages, setMessages] = useState<DeliveryMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const isTerminal = isTerminalStatus(order.status);
  const isAssignedPartner =
    viewerRole === 'delivery_partner' &&
    Boolean(currentUserUid) &&
    order.delivery_partner_id === currentUserUid;
  const canPartnerSend = isAssignedPartner && !isTerminal && activeConfig.messagingEnabled;

  useEffect(() => {
    if (!currentUserUid || !order.orderId) {
      setMessages([]);
      return;
    }

    const messagesCol = collection(db, 'orders', order.orderId, 'messages');
    const msgQuery =
      viewerRole === 'admin'
        ? query(messagesCol)
        : viewerRole === 'delivery_partner'
          ? query(messagesCol, where('delivery_partner_id', '==', currentUserUid))
          : query(messagesCol, where('userId', '==', currentUserUid));

    const unsub = onSnapshot(
      msgQuery,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => d.data({ serverTimestamps: 'estimate' }) as DeliveryMessage
        );
        list.sort((a, b) => {
          const diff =
            toMillis(a.createdAt || a.created_at) - toMillis(b.createdAt || b.created_at);
          if (diff !== 0) return diff;
          return (a.messageId || '').localeCompare(b.messageId || '');
        });
        setMessages(list);
      },
      (err) => {
        handleFirestoreError(
          err,
          OperationType.LIST,
          `orders/${order.orderId}/messages`
        );
      }
    );

    return () => unsub();
  }, [currentUserUid, order.orderId, viewerRole]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const sendMessage = async (rawBody: string) => {
    const cleanBody = rawBody.trim().slice(0, 500);
    if (!cleanBody || !currentUserUid || !canPartnerSend || sending) return;

    setSendError(null);
    setSending(true);
    const senderName = (partnerDisplayName || order.courierName || 'Delivery Partner')
      .trim()
      .slice(0, 80);

    try {
      await createDeliveryMessage({
        order,
        senderUid: currentUserUid,
        senderRole: 'delivery_partner',
        senderName,
        text: cleanBody,
        deliveryPartnerId: currentUserUid,
      });
      if (rawBody === draft) {
        setDraft('');
      }
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Unable to send delivery update right now.'
      );
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `orders/${order.orderId}/messages`
      );
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConfig.allowPartnerCustomText) return;
    void sendMessage(draft);
  };

  return (
    <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-5 py-4 border-b border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-400 flex items-center justify-center shrink-0">
            <MessageSquare className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-stone-900 dark:text-stone-100 truncate">
              {activeConfig.panelTitle || 'Delivery Updates Feed'}
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
              {order.delivery_partner_id
                ? `Updates from ${order.courierName}`
                : 'Waiting for delivery partner assignment'}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-300 shrink-0">
          {viewerRole === 'delivery_partner' ? (
            <>
              <Bike className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
              <span>Partner Dispatch Channel</span>
            </>
          ) : viewerRole === 'admin' ? (
            <>
              <Eye className="w-3.5 h-3.5 text-stone-500" />
              <span>Admin Feed Monitor</span>
            </>
          ) : (
            <>
              <Lock className="w-3.5 h-3.5 text-stone-500" />
              <span>Read-Only Updates</span>
            </>
          )}
        </span>
      </div>

      {/* Chronological Message Thread */}
      <div
        aria-live="polite"
        className="p-4 sm:p-5 space-y-3 min-h-[210px] max-h-[340px] overflow-y-auto bg-[#FAF9F6] dark:bg-[#141312]"
      >
        {messages.length === 0 ? (
          <div className="h-[170px] flex flex-col items-center justify-center text-center px-4 space-y-2">
            <ShieldCheck className="w-7 h-7 text-stone-300 dark:text-stone-700" />
            <p className="text-sm font-medium text-stone-700 dark:text-stone-300">
              No delivery updates posted yet
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400 max-w-sm">
              {viewerRole === 'delivery_partner'
                ? 'Automatic milestone updates and your predefined messages will appear here for the customer.'
                : 'Live milestone alerts and updates from your assigned delivery partner appear here automatically.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const role = msg.senderRole || msg.sender_role;
            const isSystem = role === 'system';
            const text = msg.body || msg.message || '';
            const ts = msg.createdAt || msg.created_at;

            if (isSystem) {
              return (
                <div key={msg.messageId} className="flex justify-center">
                  <div className="max-w-[92%] rounded-xl px-3.5 py-2 bg-stone-100 dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700 text-xs text-stone-700 dark:text-stone-300 flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                    <span className="font-medium">
                      {msg.senderName ? `${msg.senderName}: ` : ''}
                      {text}
                    </span>
                    <span className="text-stone-400 dark:text-stone-500 tabular-nums shrink-0">
                      {formatTimeShort(ts)}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.messageId} className="flex flex-col items-start">
                <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-stone-500 dark:text-stone-400">
                  <span className="font-semibold text-stone-800 dark:text-stone-200">
                    {msg.senderName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Delivery Partner</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatTimeShort(ts)}</span>
                </div>

                <div className="max-w-[85%] rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-sm leading-relaxed break-words bg-white dark:bg-[#23211E] text-stone-900 dark:text-stone-100 border border-stone-200 dark:border-stone-700">
                  {text}
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Footer: Delivery Partner Controls OR Strictly Read-Only Banner for Customer/Admin */}
      {canPartnerSend ? (
        <div className="p-4 border-t border-stone-200 dark:border-stone-800 space-y-3 bg-white dark:bg-[#1A1918]">
          <div>
            <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400 mb-2">
              Predefined Delivery Messages (One-Tap Send)
            </p>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {predefinedMessages.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessage(preset)}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-amber-50 hover:border-amber-300 dark:hover:bg-amber-950/50 dark:hover:border-amber-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {sendError && (
            <p className="text-xs text-red-700 dark:text-red-400">{sendError}</p>
          )}

          {activeConfig.allowPartnerCustomText ? (
            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={500}
                disabled={sending}
                placeholder={`Send custom delivery update to ${order.customerName}...`}
                aria-label="Send delivery update"
                className="flex-1 min-h-[44px] px-3.5 py-2 text-sm bg-stone-50 dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? 'Sending' : 'Send'}</span>
              </button>
            </form>
          ) : (
            <div className="px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 text-xs text-stone-500 dark:text-stone-400 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Template-only mode is enabled by the administrator. Use one-tap updates above.</span>
            </div>
          )}
        </div>
      ) : (
        <div className="px-5 py-3 bg-stone-50 dark:bg-stone-900/80 border-t border-stone-200 dark:border-stone-800 text-xs text-stone-500 dark:text-stone-400 flex items-center justify-center gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>
            {viewerRole === 'delivery_partner' && !activeConfig.messagingEnabled
              ? 'One-sided delivery messaging has been paused by the site administrator.'
              : viewerRole === 'admin'
                ? 'Read-only feed preview. Post official one-way dispatch updates from the Site & Texting Studio.'
                : isTerminal
                  ? 'Order finalized. Delivery updates are archived in read-only mode.'
                  : activeConfig.customerReadOnlyNotice || DEFAULT_SITE_MESSAGING_CONFIG.customerReadOnlyNotice}
          </span>
        </div>
      )}
    </div>
  );
};
