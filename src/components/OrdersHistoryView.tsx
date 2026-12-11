import React from 'react';
import { Camera, ChevronRight, MapPin, Package } from 'lucide-react';
import { isSafeImageUrl } from '../lib/imageUpload';
import { formatPaymentStatusLabel, getPaymentStatusTone } from '../lib/paymentClient';
import { formatDateTime, getStatusLabel, normalizeOrderStatus } from '../lib/orderStatus';
import type { OrderRecord } from '../types/talbhi';

interface OrdersHistoryViewProps {
  orders: OrderRecord[];
  onTrackOrder: (orderId: string) => void;
  onBrowseCatalog: () => void;
}

export const OrdersHistoryView: React.FC<OrdersHistoryViewProps> = ({
  orders,
  onTrackOrder,
  onBrowseCatalog,
}) => {
  if (orders.length === 0) {
    return (
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center space-y-4">
          <Package className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
          <h2 className="text-2xl font-semibold text-stone-900 dark:text-stone-100">
            No Orders Yet
          </h2>
          <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
            Your Marlboro orders, delivery tracking, and confirmation photographs will appear here.
          </p>
          <button
            type="button"
            onClick={onBrowseCatalog}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
          >
            Explore Catalog
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-4 sm:space-y-6">
      <div>
        <h2 className="text-xl sm:text-3xl font-semibold text-stone-900 dark:text-stone-100">
          Your Order History
        </h2>
        <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mt-1">
          Select any order to inspect live progress, delivery updates, or confirmation photo proof.
        </p>
      </div>

      <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl divide-y divide-stone-200 dark:divide-stone-800 overflow-hidden">
        {orders.map((order) => {
          const normStatus = normalizeOrderStatus(order.status);
          const hasProof = isSafeImageUrl(order.proof_image_url);
          return (
            <button
              key={order.orderId}
              type="button"
              onClick={() => onTrackOrder(order.orderId)}
              className="w-full text-left px-4 py-3.5 sm:px-5 sm:py-4 hover:bg-stone-50 dark:hover:bg-stone-900/70 transition-colors flex items-center justify-between gap-3 sm:gap-4 min-h-[72px]"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400 flex-wrap">
                  <span className="font-mono font-medium text-stone-900 dark:text-stone-100">
                    {order.orderId}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      normStatus === 'delivered'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : normStatus === 'cancelled'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-amber-800 dark:text-amber-400'
                    }`}
                  >
                    {getStatusLabel(order.status)}
                  </span>
                  {order.paymentStatus && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getPaymentStatusTone(
                          order.paymentStatus
                        )}`}
                      >
                        {formatPaymentStatusLabel(order.paymentStatus)}
                      </span>
                    </>
                  )}
                  {order.addressLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-stone-700 dark:text-stone-300 font-medium">
                        <MapPin className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                        {order.addressLabel}
                      </span>
                    </>
                  )}
                  {hasProof && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                        <Camera className="w-3 h-3" />
                        <span>Photo Proof</span>
                      </span>
                    </>
                  )}
                </div>

                <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                  {order.itemsSummary}
                </p>

                <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                  {formatDateTime(order.createdAt)} ·{' '}
                  {order.houseFlatNo ? `${order.houseFlatNo}, ` : ''}
                  {order.deliveryAddress}
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="text-sm font-mono font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  ₹{order.total.toFixed(2)}
                </span>
                <ChevronRight className="w-4 h-4 text-stone-400" />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
