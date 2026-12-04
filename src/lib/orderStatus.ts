import { Timestamp } from 'firebase/firestore';
import type { OrderStatus } from '../types/talbhi';

export type CanonicalOrderStatus =
  | 'confirmed'
  | 'processing'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export function normalizeOrderStatus(status: OrderStatus | string): CanonicalOrderStatus {
  switch (status) {
    case 'confirmed':
      return 'confirmed';
    case 'processing':
    case 'packing':
      return 'processing';
    case 'out_for_delivery':
    case 'dispatched':
    case 'en_route':
    case 'arriving':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'confirmed';
  }
}

export const CANONICAL_STATUS_LABELS: Record<CanonicalOrderStatus, string> = {
  confirmed: 'Confirmed',
  processing: 'Processing',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export function getStatusLabel(status: OrderStatus | string): string {
  return CANONICAL_STATUS_LABELS[normalizeOrderStatus(status)];
}

export function isTerminalStatus(status: OrderStatus | string): boolean {
  const norm = normalizeOrderStatus(status);
  return norm === 'delivered' || norm === 'cancelled';
}

export function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts) {
    try {
      return (ts as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  if (typeof ts === 'number') return ts;
  return 0;
}

export function formatDateTime(ts: unknown): string {
  if (!ts) return 'Pending';
  let date: Date | null = null;
  if (ts instanceof Timestamp) {
    date = ts.toDate();
  } else if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
    try {
      date = (ts as { toDate: () => Date }).toDate();
    } catch {
      date = null;
    }
  } else if (ts instanceof Date) {
    date = ts;
  }
  if (!date || Number.isNaN(date.getTime())) return 'Pending';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeShort(ts: unknown): string {
  if (!ts) return 'Sending...';
  let date: Date | null = null;
  if (ts instanceof Timestamp) {
    date = ts.toDate();
  } else if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
    try {
      date = (ts as { toDate: () => Date }).toDate();
    } catch {
      date = null;
    }
  }
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
