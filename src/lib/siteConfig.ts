import { ref, remove, set } from 'firebase/database';
import { deleteDoc, doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { auth, db, rtdb } from './firebase';
import type { Product, SiteMessagingConfig } from '../types/talbhi';

export const DEFAULT_PREDEFINED_MESSAGES: string[] = [
  'Order picked up and on the way',
  'Reaching your location in 5 mins',
  'I have arrived at your building gate',
  'Calling you now for doorstep handoff',
  'Left securely as instructed — sharing photo proof',
];

export const DEFAULT_SITE_MESSAGING_CONFIG: SiteMessagingConfig = {
  configId: 'messaging',
  messagingEnabled: true,
  allowPartnerCustomText: true,
  panelTitle: 'Delivery Updates Feed',
  customerReadOnlyNotice:
    'One-way delivery updates. Only your assigned delivery partner or dispatch can post messages here.',
  predefinedMessages: [...DEFAULT_PREDEFINED_MESSAGES],
  broadcastEnabled: false,
  broadcastTitle: 'Mumbai Hub Dispatch Notice',
  broadcastBody: '',
  broadcastSenderLabel: 'TALBHI Dispatch',
};

export function sanitizeProductImageUrl(rawUrl?: string): string {
  const trimmed = (rawUrl || '').trim().slice(0, 500);
  if (!trimmed) return '';
  if (
    /^\/src\/assets\/images\/[a-zA-Z0-9_\-.]+\.(jpg|jpeg|png|webp)$/i.test(trimmed) ||
    /^https:\/\/.+/i.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

export function sanitizeAccentTone(raw?: string): string {
  const trimmed = (raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : '#1F2937';
}

export function mergeCatalogProducts(
  baseCatalog: Product[],
  firestoreProducts: Product[],
  inventoryById: Record<string, number>
): Product[] {
  const overrideMap = new Map<string, Product>();
  firestoreProducts.forEach((p) => {
    overrideMap.set(p.id, p);
  });

  const mergedBase = baseCatalog.map((item) => {
    const override = overrideMap.get(item.id);
    if (override) {
      overrideMap.delete(item.id);
    }
    const merged: Product = override
      ? {
          ...item,
          ...override,
          isActive: override.isActive !== false,
        }
      : {
          ...item,
          isActive: true,
        };
    return {
      ...merged,
      stockCount:
        inventoryById[merged.id] !== undefined ? inventoryById[merged.id] : merged.stockCount,
    };
  });

  const extraProducts = Array.from(overrideMap.values()).map((extra) => ({
    ...extra,
    isActive: extra.isActive !== false,
    stockCount:
      inventoryById[extra.id] !== undefined ? inventoryById[extra.id] : extra.stockCount,
  }));

  return [...mergedBase, ...extraProducts];
}

export async function fetchServerCatalogProducts(): Promise<Product[]> {
  try {
    const res = await fetch('/api/catalog/products', {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { products?: Product[] };
    return Array.isArray(data.products) ? data.products : [];
  } catch {
    return [];
  }
}

export async function saveCatalogProduct(product: Product): Promise<void> {
  const cleanId = product.id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);

  if (!cleanId) {
    throw new Error('Product ID must contain alphanumeric characters.');
  }

  const cleanStock = Math.max(0, Math.min(1000, Math.round(Number(product.stockCount) || 0)));
  const cleanPrice = Math.max(1, Math.min(50000, Math.round(Number(product.price) || 0)));
  const cleanImageUrl = sanitizeProductImageUrl(product.imageUrl);
  const cleanAccent = sanitizeAccentTone(product.accentTone);
  const cleanTag = (product.tag || '').trim().slice(0, 40);

  const firestorePayload: Record<string, unknown> = {
    id: cleanId,
    name: product.name.trim().slice(0, 80) || 'Untitled Pack',
    brandName: product.brandName.trim().slice(0, 40) || 'Marlboro',
    brandLine: product.brandLine.trim().slice(0, 80) || 'Godfrey Phillips · PMI',
    brandGroup: 'Marlboro',
    category: product.category,
    packSize: product.packSize.trim().slice(0, 30) || '20 Sticks',
    strengthLabel: product.strengthLabel.trim().slice(0, 40) || 'Balanced',
    nicotineMg: product.nicotineMg.trim().slice(0, 20) || '0.7 mg',
    tarMg: product.tarMg.trim().slice(0, 20) || '8 mg',
    price: cleanPrice,
    accentTone: cleanAccent,
    description:
      product.description.trim().slice(0, 400) ||
      'Climate-sealed pack dispatched from the TALBHI hub.',
    tastingNotes:
      product.tastingNotes.trim().slice(0, 160) || 'Smooth Virginia · Clean finish',
    stockCount: cleanStock,
    isActive: product.isActive !== false,
    updatedAt: serverTimestamp(),
  };

  if (cleanImageUrl) {
    firestorePayload.imageUrl = cleanImageUrl;
  }
  if (cleanTag) {
    firestorePayload.tag = cleanTag;
  }

  let savedToServer = false;
  let savedToFirestore = false;
  let firestoreError: unknown = null;

  try {
    const token = await auth.currentUser?.getIdToken().catch(() => '');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'TALBHI-App',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch('/api/admin/products', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        ...firestorePayload,
        updatedAt: Date.now(),
      }),
    });
    if (res.ok) {
      savedToServer = true;
    }
  } catch {
    // Express API optional in static Firebase Hosting deployments
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'products', cleanId), firestorePayload);
    batch.set(doc(db, 'inventory', cleanId), {
      productId: cleanId,
      stockCount: cleanStock,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    savedToFirestore = true;
  } catch (err) {
    firestoreError = err;
  }

  if (rtdb) {
    void set(ref(rtdb, `products/${cleanId}`), {
      ...firestorePayload,
      updatedAt: Date.now(),
    }).catch(() => {});
  }

  if (!savedToServer && !savedToFirestore) {
    throw firestoreError instanceof Error
      ? firestoreError
      : new Error('Unable to save catalog product.');
  }
}

export async function updateProductStockOnly(productId: string, nextStock: number): Promise<void> {
  const cleanStock = Math.max(0, Math.min(1000, Math.round(nextStock)));
  await setDoc(doc(db, 'inventory', productId), {
    productId,
    stockCount: cleanStock,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteCatalogProduct(productId: string): Promise<void> {
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => '');
    const headers: Record<string, string> = {
      'X-Requested-With': 'TALBHI-App',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    await fetch(`/api/admin/products/${encodeURIComponent(productId)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers,
    });
  } catch {
    // Ignore if running without Node server
  }
  await deleteDoc(doc(db, 'products', productId)).catch(() => {});
  if (rtdb) {
    void remove(ref(rtdb, `products/${productId}`)).catch(() => {});
  }
}

export async function saveSiteMessagingConfig(
  config: Omit<SiteMessagingConfig, 'configId' | 'updatedByUid' | 'updatedAt'>,
  adminUid: string
): Promise<void> {
  const cleanTemplates = config.predefinedMessages
    .map((m) => m.trim().slice(0, 160))
    .filter(Boolean)
    .slice(0, 12);

  if (cleanTemplates.length === 0) {
    throw new Error('At least one predefined quick-text template is required.');
  }

  const payload = {
    configId: 'messaging' as const,
    messagingEnabled: Boolean(config.messagingEnabled),
    allowPartnerCustomText: Boolean(config.allowPartnerCustomText),
    panelTitle: config.panelTitle.trim().slice(0, 80) || 'Delivery Updates Feed',
    customerReadOnlyNotice:
      config.customerReadOnlyNotice.trim().slice(0, 240) ||
      DEFAULT_SITE_MESSAGING_CONFIG.customerReadOnlyNotice,
    predefinedMessages: cleanTemplates,
    broadcastEnabled: Boolean(config.broadcastEnabled),
    broadcastTitle: config.broadcastTitle.trim().slice(0, 80),
    broadcastBody: config.broadcastBody.trim().slice(0, 320),
    broadcastSenderLabel: config.broadcastSenderLabel.trim().slice(0, 60) || 'TALBHI Dispatch',
    updatedByUid: adminUid,
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'siteConfig', 'messaging'), payload);

  if (rtdb) {
    void set(ref(rtdb, 'siteConfig/messaging'), {
      ...payload,
      updatedAt: Date.now(),
    }).catch(() => {});
  }
}
