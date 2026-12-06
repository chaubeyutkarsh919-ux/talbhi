import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { deleteDoc, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  Briefcase,
  CheckCircle2,
  Edit3,
  Home,
  Lock,
  MapPin,
  Phone,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { SavedAddress } from '../types/talbhi';

interface AddressBookViewProps {
  user: User | null;
  addresses: SavedAddress[];
  activeAddressId: string | null;
  onSelectActiveAddress: (addressId: string) => void;
  onOpenNewAddress: () => void;
  onEditAddress: (address: SavedAddress) => void;
  onSignIn: () => Promise<void>;
  onContinueToShop: () => void;
}

function getLabelIcon(label: SavedAddress['label']) {
  if (label === 'Home') return Home;
  if (label === 'Work') return Briefcase;
  if (label === 'Friends & Family') return Users;
  return MapPin;
}

export const AddressBookView: React.FC<AddressBookViewProps> = ({
  user,
  addresses,
  activeAddressId,
  onSelectActiveAddress,
  onOpenNewAddress,
  onEditAddress,
  onSignIn,
  onContinueToShop,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleSetDefault = async (target: SavedAddress) => {
    onSelectActiveAddress(target.addressId);
    if (!user) return;
    setBusyId(target.addressId);
    try {
      const batch = writeBatch(db);
      addresses.forEach((addr) => {
        if (addr.addressId === target.addressId) {
          batch.update(doc(db, 'addresses', addr.addressId), {
            isDefault: true,
            updatedAt: serverTimestamp(),
          });
        } else if (addr.isDefault) {
          batch.update(doc(db, 'addresses', addr.addressId), {
            isDefault: false,
            updatedAt: serverTimestamp(),
          });
        }
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `addresses/${target.addressId}`);
    }
    setBusyId(null);
  };

  const handleDelete = async (addressId: string) => {
    if (!user) return;
    setBusyId(addressId);
    try {
      await deleteDoc(doc(db, 'addresses', addressId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `addresses/${addressId}`);
    }
    setBusyId(null);
  };

  if (!user) {
    return (
      <section className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-stone-100 dark:bg-stone-900 text-stone-900 dark:text-stone-100 flex items-center justify-center mx-auto">
            <MapPin className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold text-stone-900 dark:text-stone-100">
              Saved Delivery Addresses
            </h2>
            <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
              Sign in with Google to save Home, Work, and custom delivery locations with flat numbers, floor details, landmarks, and rider instructions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
          >
            <Lock className="w-4 h-4" />
            <span>Sign in with Google</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <p className="text-xs font-medium text-amber-800 dark:text-amber-400">
            Express Dispatch · Mumbai Hub
          </p>
          <h2 className="text-xl sm:text-3xl font-semibold text-stone-900 dark:text-stone-100 mt-0.5">
            Saved Delivery Addresses
          </h2>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-400 mt-1">
            Manage flat numbers, landmarks, receiver contacts, and rider delivery instructions.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenNewAddress}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add New Address</span>
        </button>
      </div>

      {addresses.length === 0 ? (
        <div className="bg-white dark:bg-[#1A1918] border border-stone-200 dark:border-stone-800 rounded-2xl p-8 text-center space-y-4">
          <MapPin className="w-10 h-10 text-stone-300 dark:text-stone-700 mx-auto" />
          <div className="space-y-1">
            <h3 className="text-lg font-semibold text-stone-900 dark:text-stone-100">No Saved Addresses Yet</h3>
            <p className="text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
              Add your flat or house number, floor, nearby landmark, and arrival instructions for 18-minute doorstep delivery.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenNewAddress}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add First Delivery Address</span>
          </button>
        </div>
      ) : (
        <div className="grid gap-4">
          {addresses.map((addr) => {
            const Icon = getLabelIcon(addr.label);
            const isActive = addr.addressId === activeAddressId || addr.isDefault;
            const displayTag =
              addr.label === 'Other' && addr.customLabel ? addr.customLabel : addr.label;

            return (
              <div
                key={addr.addressId}
                className={`bg-white dark:bg-[#1A1918] rounded-2xl border p-4 sm:p-5 transition-colors ${
                  isActive
                    ? 'border-stone-900 dark:border-stone-200 ring-1 ring-stone-900/10 dark:ring-stone-100/15'
                    : 'border-stone-200 dark:border-stone-800'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-900 dark:text-stone-100">
                        <Icon className="w-4 h-4 text-amber-800 dark:text-amber-400 shrink-0" aria-hidden="true" />
                        {displayTag}
                      </span>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          Delivering Here
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-medium text-stone-900 dark:text-stone-100 break-words">
                      {addr.houseFlatNo}
                      {addr.floor ? `, ${addr.floor}` : ''} · {addr.apartmentRoadArea}
                    </p>

                    <p className="text-xs text-stone-600 dark:text-stone-400 break-words">{addr.formattedAddress}</p>

                    {addr.landmark && (
                      <p className="text-xs text-stone-600 dark:text-stone-400 break-words">
                        Landmark: <span className="font-medium text-stone-800 dark:text-stone-200">{addr.landmark}</span>
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-stone-600 dark:text-stone-400">
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-stone-400 shrink-0" aria-hidden="true" />
                        {addr.receiverName} · {addr.receiverPhone}
                      </span>
                      {addr.deliveryInstructions && (
                        <span className="text-amber-900 dark:text-amber-300 font-medium break-words">
                          Note: {addr.deliveryInstructions}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!isActive && (
                      <button
                        type="button"
                        disabled={busyId === addr.addressId}
                        onClick={() => void handleSetDefault(addr)}
                        className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                      >
                        Deliver Here
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onEditAddress(addr)}
                      aria-label={`Edit ${displayTag} address`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === addr.addressId}
                      onClick={() => void handleDelete(addr.addressId)}
                      aria-label={`Delete ${displayTag} address`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-stone-200 dark:border-stone-700 text-stone-500 dark:text-stone-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {addresses.length > 0 && (
        <div className="pt-2">
          <button
            type="button"
            onClick={onContinueToShop}
            className="min-h-[44px] px-5 py-2.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 text-sm font-medium hover:bg-stone-50 dark:hover:bg-stone-800 transition-colors"
          >
            Back to Reserve Catalog
          </button>
        </div>
      )}
    </section>
  );
};
