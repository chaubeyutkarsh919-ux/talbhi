import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  BellOff,
  Briefcase,
  Check,
  Crosshair,
  DoorOpen,
  Home,
  MapPin,
  PhoneCall,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_DESTINATION } from '../data/catalog';
import { AddressAutocomplete } from './AddressAutocomplete';
import type { AddressLabel, SavedAddress } from '../types/talbhi';

interface AddressFormModalProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  hasMapsApiKey: boolean;
  existingAddresses: SavedAddress[];
  editingAddress?: SavedAddress | null;
  onSignIn: () => Promise<void>;
  onSaved?: (saved: SavedAddress) => void;
}

const ADDRESS_LABELS: Array<{ id: AddressLabel; icon: React.FC<{ className?: string }> }> = [
  { id: 'Home', icon: Home },
  { id: 'Work', icon: Briefcase },
  { id: 'Friends & Family', icon: Users },
  { id: 'Other', icon: MapPin },
];

const INSTRUCTION_OPTIONS = [
  { id: 'Avoid ringing bell', icon: BellOff },
  { id: 'Leave at door', icon: DoorOpen },
  { id: 'Leave with security guard', icon: Shield },
  { id: 'Call on arrival', icon: PhoneCall },
] as const;

export const AddressFormModal: React.FC<AddressFormModalProps> = ({
  open,
  onClose,
  user,
  hasMapsApiKey,
  existingAddresses,
  editingAddress,
  onSignIn,
  onSaved,
}) => {
  const [label, setLabel] = useState<AddressLabel>('Home');
  const [customLabel, setCustomLabel] = useState('');
  const [houseFlatNo, setHouseFlatNo] = useState('');
  const [floor, setFloor] = useState('');
  const [apartmentRoadArea, setApartmentRoadArea] = useState('');
  const [landmark, setLandmark] = useState('');
  const [formattedAddress, setFormattedAddress] = useState(DEFAULT_DESTINATION.address);
  const [lat, setLat] = useState(DEFAULT_DESTINATION.lat);
  const [lng, setLng] = useState(DEFAULT_DESTINATION.lng);
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [selectedInstructions, setSelectedInstructions] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState('');
  const [setAsDefault, setSetAsDefault] = useState(true);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);

    if (editingAddress) {
      setLabel(editingAddress.label);
      setCustomLabel(editingAddress.customLabel || '');
      setHouseFlatNo(editingAddress.houseFlatNo);
      setFloor(editingAddress.floor || '');
      setApartmentRoadArea(editingAddress.apartmentRoadArea);
      setLandmark(editingAddress.landmark || '');
      setFormattedAddress(editingAddress.formattedAddress);
      setLat(editingAddress.lat);
      setLng(editingAddress.lng);
      setReceiverName(editingAddress.receiverName);
      setReceiverPhone(editingAddress.receiverPhone);
      setSetAsDefault(editingAddress.isDefault);

      const parts = editingAddress.deliveryInstructions
        ? editingAddress.deliveryInstructions.split(' · ').filter(Boolean)
        : [];
      const presets = parts.filter((p) =>
        INSTRUCTION_OPTIONS.some((opt) => opt.id === p)
      );
      const extras = parts.filter(
        (p) => !INSTRUCTION_OPTIONS.some((opt) => opt.id === p)
      );
      setSelectedInstructions(presets);
      setCustomNote(extras.join(' · '));
    } else {
      setLabel('Home');
      setCustomLabel('');
      setHouseFlatNo('');
      setFloor('');
      setApartmentRoadArea('Pali Hill, Bandra West, Mumbai');
      setLandmark('');
      setFormattedAddress(DEFAULT_DESTINATION.address);
      setLat(DEFAULT_DESTINATION.lat);
      setLng(DEFAULT_DESTINATION.lng);
      setReceiverName(user?.displayName || '');
      setReceiverPhone('');
      setSelectedInstructions(['Call on arrival']);
      setCustomNote('');
      setSetAsDefault(existingAddresses.length === 0 || true);
    }
  }, [open, editingAddress, user?.displayName, existingAddresses.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const toggleInstruction = (item: string) => {
    setSelectedInstructions((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]
    );
  };

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError('Location services are not available in this browser.');
      return;
    }
    setError(null);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextLat = Number(position.coords.latitude.toFixed(6));
        const nextLng = Number(position.coords.longitude.toFixed(6));
        setLat(nextLat);
        setLng(nextLng);
        const gpsText = `Pinned GPS Location (${nextLat.toFixed(4)}, ${nextLng.toFixed(4)})`;
        setFormattedAddress((curr) =>
          curr === DEFAULT_DESTINATION.address || curr.startsWith('Pinned GPS') ? gpsText : curr
        );
        setLocating(false);
      },
      () => {
        setError('Unable to fetch GPS location. Please search your street or building below.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!user) {
      await onSignIn();
      return;
    }

    const cleanFlat = houseFlatNo.trim();
    const cleanArea = apartmentRoadArea.trim();
    const cleanFormatted = (formattedAddress.trim() || cleanArea).slice(0, 220);
    const cleanReceiver = receiverName.trim();
    const cleanPhone = receiverPhone.trim();

    if (cleanFlat.length < 1) {
      setError('Please enter House / Flat / Block No.');
      return;
    }
    if (cleanArea.length < 2) {
      setError('Please enter Apartment, Building, or Area.');
      return;
    }
    if (cleanFormatted.length < 5) {
      setError('Please enter or select a valid street address.');
      return;
    }
    if (cleanReceiver.length < 2) {
      setError("Please enter the receiver's name.");
      return;
    }
    if (cleanPhone.length < 7) {
      setError("Please enter a valid receiver's phone number.");
      return;
    }

    const combinedInstructions = [
      ...selectedInstructions,
      ...(customNote.trim() ? [customNote.trim()] : []),
    ]
      .join(' · ')
      .slice(0, 200);

    const addressId =
      editingAddress?.addressId || `ADDR-${Date.now().toString(36).toUpperCase()}`;

    const basePayload = {
      addressId,
      userId: user.uid,
      label,
      customLabel: label === 'Other' ? customLabel.trim().slice(0, 40) : '',
      houseFlatNo: cleanFlat.slice(0, 100),
      floor: floor.trim().slice(0, 40),
      apartmentRoadArea: cleanArea.slice(0, 160),
      landmark: landmark.trim().slice(0, 120),
      formattedAddress: cleanFormatted,
      lat,
      lng,
      receiverName: cleanReceiver.slice(0, 80),
      receiverPhone: cleanPhone.slice(0, 20),
      deliveryInstructions: combinedInstructions,
      isDefault: setAsDefault,
    };

    setSaving(true);
    try {
      if (setAsDefault && existingAddresses.length > 0) {
        const batch = writeBatch(db);
        existingAddresses.forEach((addr) => {
          if (addr.addressId !== addressId && addr.isDefault) {
            batch.update(doc(db, 'addresses', addr.addressId), {
              isDefault: false,
              updatedAt: serverTimestamp(),
            });
          }
        });
        await batch.commit();
      }

      if (editingAddress) {
        await updateDoc(doc(db, 'addresses', addressId), {
          label: basePayload.label,
          customLabel: basePayload.customLabel,
          houseFlatNo: basePayload.houseFlatNo,
          floor: basePayload.floor,
          apartmentRoadArea: basePayload.apartmentRoadArea,
          landmark: basePayload.landmark,
          formattedAddress: basePayload.formattedAddress,
          lat: basePayload.lat,
          lng: basePayload.lng,
          receiverName: basePayload.receiverName,
          receiverPhone: basePayload.receiverPhone,
          deliveryInstructions: basePayload.deliveryInstructions,
          isDefault: basePayload.isDefault,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'addresses', addressId), {
          ...basePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      onSaved?.(basePayload);
      onClose();
    } catch (err) {
      setError('Could not save this address. Please review the fields and try again.');
      handleFirestoreError(
        err,
        editingAddress ? OperationType.UPDATE : OperationType.CREATE,
        `addresses/${addressId}`
      );
    }
    setSaving(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 dark:bg-black/70 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="address-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl bg-white dark:bg-[#1A1918] rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-stone-800 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between shrink-0">
          <div>
            <h2 id="address-modal-title" className="text-lg font-semibold text-stone-900 dark:text-stone-100">
              {editingAddress ? 'Edit Delivery Address' : 'Enter Complete Address'}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
              Detailed flat, floor &amp; landmark info helps your rider arrive faster.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close address form"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-stone-500 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:py-5 space-y-4 sm:space-y-5">
          {/* Save Address As */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-stone-700 dark:text-stone-300 block">Save address as</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ADDRESS_LABELS.map(({ id, icon: Icon }) => {
                const active = label === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setLabel(id)}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      active
                        ? 'border-amber-700 bg-amber-50 text-amber-900 dark:border-amber-500 dark:bg-amber-950/60 dark:text-amber-200'
                        : 'border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{id}</span>
                  </button>
                );
              })}
            </div>
            {label === 'Other' && (
              <input
                type="text"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="Custom tag (e.g. Gym, Studio, Terrace)"
                maxLength={40}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
              />
            )}
          </div>

          {/* Search Locality / Map Pin */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="modal-address-search"
                className="text-xs font-medium text-stone-700 dark:text-stone-300"
              >
                Street / Locality Search
              </label>
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={locating}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300 py-1"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{locating ? 'Locating...' : 'Use Current GPS'}</span>
              </button>
            </div>

            {hasMapsApiKey ? (
              <AddressAutocomplete
                id="modal-address-search"
                value={formattedAddress}
                onChange={setFormattedAddress}
                onSelectLocation={(loc) => {
                  setFormattedAddress(loc.address);
                  setLat(loc.lat);
                  setLng(loc.lng);
                  const areaSlice = loc.address.split(',').slice(0, 2).join(',').trim();
                  if (areaSlice && !apartmentRoadArea) {
                    setApartmentRoadArea(areaSlice);
                  }
                }}
                placeholder="Search building, society, or street..."
              />
            ) : (
              <input
                id="modal-address-search"
                type="text"
                value={formattedAddress}
                onChange={(e) => setFormattedAddress(e.target.value)}
                placeholder="Search building, society, or street..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
              />
            )}
            <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400 tabular-nums">
              Pin coordinates: {lat.toFixed(4)}, {lng.toFixed(4)}
            </p>
          </div>

          {/* Blinkit / Swiggy House, Floor, Apartment, Landmark */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
                House / Flat / Block No. *
              </span>
              <input
                type="text"
                required
                maxLength={100}
                value={houseFlatNo}
                onChange={(e) => setHouseFlatNo(e.target.value)}
                placeholder="e.g. Flat 402, B-Wing"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-stone-700 dark:text-stone-300">Floor (Optional)</span>
              <input
                type="text"
                maxLength={40}
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
                placeholder="e.g. 4th Floor"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
              Apartment / Building / Road / Area *
            </span>
            <input
              type="text"
              required
              maxLength={160}
              value={apartmentRoadArea}
              onChange={(e) => setApartmentRoadArea(e.target.value)}
              placeholder="e.g. Sea Breeze Residency, Pali Hill, Bandra West"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
              Nearby Landmark (Optional)
            </span>
            <input
              type="text"
              maxLength={120}
              value={landmark}
              onChange={(e) => setLandmark(e.target.value)}
              placeholder="e.g. Opposite Candies Cafe / Near Metro Gate 2"
              className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
            />
          </label>

          {/* Receiver's Contact Details */}
          <div className="pt-2 border-t border-stone-200 dark:border-stone-800 space-y-3.5">
            <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
              Receiver Details (for courier handoff)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-stone-300">Receiver&apos;s Name *</span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                  placeholder="Full name"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-stone-300">Receiver&apos;s Phone *</span>
                <input
                  type="tel"
                  required
                  maxLength={20}
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value)}
                  placeholder="+91 98201 55410"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
                />
              </label>
            </div>
          </div>

          {/* Delivery Instructions */}
          <div className="pt-2 border-t border-stone-200 dark:border-stone-800 space-y-2.5">
            <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 block">
              Delivery Instructions
            </span>
            <div className="grid grid-cols-2 gap-2">
              {INSTRUCTION_OPTIONS.map(({ id, icon: Icon }) => {
                const selected = selectedInstructions.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggleInstruction(id)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs font-medium flex items-center gap-2 transition-colors ${
                      selected
                        ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950'
                        : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-900 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="leading-tight">{id}</span>
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              maxLength={100}
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="Optional note for rider (e.g. Gate pass code #4412)"
              className="w-full min-h-[42px] px-3.5 py-2 text-xs bg-white dark:bg-stone-900 border border-stone-300 dark:border-stone-700 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-700/30 focus:border-amber-700"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-stone-700 dark:text-stone-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={setAsDefault}
              onChange={(e) => setSetAsDefault(e.target.checked)}
              className="w-4 h-4 accent-stone-900 dark:accent-stone-100 rounded"
            />
            <span>Set as my active delivery address</span>
          </label>

          {error && (
            <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-xl px-3.5 py-2.5">
              {error}
            </p>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white disabled:opacity-50 text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              <Check className="w-4 h-4" />
              <span>
                {!user
                  ? 'Sign in with Google to Save Address'
                  : saving
                    ? 'Saving Address...'
                    : editingAddress
                      ? 'Update Address Details'
                      : 'Save Address & Deliver Here'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
