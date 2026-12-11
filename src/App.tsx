import React, { useEffect, useMemo, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bike,
  Home,
  LogIn,
  LogOut,
  MapPin,
  Package,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
} from 'lucide-react';
import { off, onValue, ref } from 'firebase/database';
import {
  adminGoogleProvider,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  rtdb,
} from './lib/firebase';
import { toMillis } from './lib/orderStatus';
import { TALBHI_CATALOG } from './data/catalog';
import {
  DEFAULT_SITE_MESSAGING_CONFIG,
  fetchServerCatalogProducts,
  mergeCatalogProducts,
} from './lib/siteConfig';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CustomerLoginPage, type LoginPageMode } from './components/CustomerLoginPage';
import { CatalogView } from './components/CatalogView';
import { AddressBookView } from './components/AddressBookView';
import { AddressFormModal } from './components/AddressFormModal';
import { LiveTrackingView } from './components/LiveTrackingView';
import { OrdersHistoryView } from './components/OrdersHistoryView';
import { PaymentGatewayView } from './components/PaymentGatewayView';
import { DeliveryPartnerDashboard } from './components/DeliveryPartnerDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { SiteControlAdminDashboard } from './components/SiteControlAdminDashboard';
import { AdminAuthGate } from './components/AdminAuthGate';
import { ProductDetailSheet } from './components/ProductDetailSheet';
import { CartDrawer } from './components/CartDrawer';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ThemeSwitcher } from './components/ThemeSwitcher';
import { SoapFloodRim } from './components/SoapFloodRim';
import { useThemePreference } from './hooks/useThemePreference';
import {
  fetchAdminDashboardData,
  fetchAdminSessionStatus,
  logoutBackendSessions,
  refreshFirebaseIdTokenClaims,
  syncBackendUserSession,
  type AdminSessionStatus,
} from './lib/adminAuthClient';
import {
  defaultPathForRole,
  defaultViewForRole,
  isAuthorizedAdminEmail,
  resolveUserRoleFromClaims,
  type CustomRoleClaims,
} from './lib/roleAuth';
import { syncUserToRtdb } from './lib/rtdbSync';
import type {
  AppView,
  CartItem,
  DeliveryProofRecord,
  InventoryRecord,
  OrderRecord,
  Product,
  SavedAddress,
  SiteMessagingConfig,
  UserProfile,
  UserRole,
} from './types/talbhi';

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

const ROLE_LABELS: Record<UserRole, string> = {
  customer: 'Customer',
  delivery_partner: 'Delivery Partner',
  admin: 'Administrator',
};

function viewFromPathname(pathname: string): AppView {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/admin/studio' || clean === '/site-admin') return 'admin_studio';
  if (clean === '/admin' || clean.startsWith('/admin/')) return 'admin';
  if (clean === '/delivery' || clean.startsWith('/delivery/') || clean === '/partner') {
    return 'partner';
  }
  if (clean === '/checkout' || clean === '/payment') return 'payment';
  if (clean === '/orders') return 'orders';
  if (clean === '/tracking') return 'tracking';
  if (clean === '/addresses') return 'addresses';
  if (clean === '/customer' || clean.startsWith('/customer/')) return 'catalog';
  return 'catalog';
}

function pathnameForView(view: AppView): string {
  switch (view) {
    case 'admin_studio':
      return '/admin/studio';
    case 'admin':
      return '/admin';
    case 'partner':
      return '/delivery';
    case 'payment':
      return '/checkout';
    case 'orders':
      return '/orders';
    case 'tracking':
      return '/tracking';
    case 'addresses':
      return '/addresses';
    default:
      return '/customer';
  }
}

function TalbhiShell() {
  const {
    preference: themePreference,
    resolvedTheme,
    visualTheme,
    isTransitioning: isThemeTransitioning,
    floodState,
    setPreference: setThemePreference,
  } = useThemePreference();

  const [activeView, setActiveView] = useState<AppView>(() =>
    viewFromPathname(typeof window !== 'undefined' ? window.location.pathname : '/')
  );
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [claimsReady, setClaimsReady] = useState(false);
  const [tokenClaims, setTokenClaims] = useState<CustomRoleClaims>({
    admin: false,
    deliveryPartner: false,
  });
  const [guestMode, setGuestMode] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [loginMode, setLoginMode] = useState<LoginPageMode>(() => {
    if (typeof window !== 'undefined') {
      const clean = window.location.pathname.replace(/\/+$/, '');
      if (clean === '/admin' || clean === '/admin/studio' || clean === '/site-admin') {
        return 'admin';
      }
    }
    return 'standard';
  });
  const [adminSessionStatus, setAdminSessionStatus] = useState<AdminSessionStatus | null>(null);
  const pendingLoginRedirectRef = useRef(false);
  const pendingLoginIntentRef = useRef<LoginPageMode>('standard');
  const lastClaimRefreshRef = useRef(0);

  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [activeAddressId, setActiveAddressId] = useState<string | null>(null);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [editingAddress, setEditingAddress] = useState<SavedAddress | null>(null);

  const [inventoryById, setInventoryById] = useState<Record<string, number>>({});
  const [firestoreProducts, setFirestoreProducts] = useState<Product[]>([]);
  const [rtdbProducts, setRtdbProducts] = useState<Product[]>([]);
  const [serverProducts, setServerProducts] = useState<Product[]>([]);
  const [messagingConfig, setMessagingConfig] = useState<SiteMessagingConfig>(
    DEFAULT_SITE_MESSAGING_CONFIG
  );
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [partnerOrders, setPartnerOrders] = useState<OrderRecord[]>([]);
  const [adminOrders, setAdminOrders] = useState<OrderRecord[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);
  const [adminProofs, setAdminProofs] = useState<DeliveryProofRecord[]>([]);
  const [adminDataError, setAdminDataError] = useState<string | null>(null);
  const [adminSyncNonce, setAdminSyncNonce] = useState(0);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Trusted role derived strictly from verified Firebase ID Token Custom Claims
  const activeRole: UserRole = tokenClaims.admin
    ? 'admin'
    : tokenClaims.deliveryPartner
      ? 'delivery_partner'
      : 'customer';
  const isAdminClaimVerified = Boolean(authReady && claimsReady && user && tokenClaims.admin);
  const requiresAdminMfa = Boolean(
    isAdminClaimVerified &&
      adminSessionStatus?.mfaEnabled &&
      !adminSessionStatus?.adminSessionActive
  );
  const isServerAdminVerified = Boolean(isAdminClaimVerified && !requiresAdminMfa);

  const navigateToView = (nextView: AppView, replace = false) => {
    if ((nextView === 'admin' || nextView === 'admin_studio') && !tokenClaims.admin) {
      return;
    }
    if (nextView === 'partner' && !tokenClaims.deliveryPartner) {
      return;
    }
    setActiveView(nextView);
    if (typeof window !== 'undefined') {
      const targetPath = pathnameForView(nextView);
      if (window.location.pathname !== targetPath) {
        if (replace) {
          window.history.replaceState({ view: nextView }, '', targetPath);
        } else {
          window.history.pushState({ view: nextView }, '', targetPath);
        }
      }
    }
  };

  useEffect(() => {
    const handlePopState = () => {
      setActiveView(viewFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const handleQuotaEvent = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaEvent);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaEvent);
  }, []);

  const refreshBackendAuthState = async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      try {
        const status = await fetchAdminSessionStatus();
        setAdminSessionStatus(status);
      } catch {
        setAdminSessionStatus(null);
      }
      return;
    }

    try {
      const sessionRes = await syncBackendUserSession();
      if (sessionRes.claimsSynced) {
        await firebaseUser.getIdToken(true);
      }
    } catch {
      // Backend will reject protected requests with 401/403 if token sync fails
    }

    try {
      const status = await fetchAdminSessionStatus();
      setAdminSessionStatus(status);
    } catch {
      setAdminSessionStatus(null);
    }
  };

  useEffect(() => {
    let mounted = true;
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!mounted) return;
      setUser(firebaseUser);
      setAuthReady(true);

      if (firebaseUser) {
        setGuestMode(false);
        setClaimsReady(false);
        const forceRefresh = pendingLoginRedirectRef.current;
        const loginIntent = pendingLoginIntentRef.current;
        try {
          const resolved = await resolveUserRoleFromClaims(firebaseUser, forceRefresh);
          if (!mounted) return;
          if (loginIntent === 'admin' && !resolved.claims.admin) {
            pendingLoginIntentRef.current = 'standard';
            pendingLoginRedirectRef.current = false;
            setTokenClaims({ admin: false, deliveryPartner: false });
            setAdminSessionStatus(null);
            setAuthError(
              'Access denied: This Google account does not have Administrator privileges. Use an authorized Admin account or switch to Account Sign-In.'
            );
            try {
              await logoutBackendSessions();
            } catch {
              // Ignore backend cleanup errors during denied admin login
            }
            await signOut(auth);
            return;
          }

          lastClaimRefreshRef.current = Date.now();
          setTokenClaims(resolved.claims);
          await refreshBackendAuthState(firebaseUser);
          if (!mounted) return;
          setClaimsReady(true);

          const currentPath =
            typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') || '/' : '/';
          const shouldRedirectByRole =
            forceRefresh ||
            currentPath === '/' ||
            currentPath === '/partner' ||
            ((currentPath.startsWith('/admin') || currentPath === '/site-admin') &&
              resolved.role !== 'admin') ||
            (currentPath.startsWith('/delivery') && resolved.role !== 'delivery_partner');

          if (shouldRedirectByRole) {
            const targetView =
              loginIntent === 'admin' && resolved.claims.admin
                ? 'admin'
                : defaultViewForRole(resolved.role);
            const targetPath =
              loginIntent === 'admin' && resolved.claims.admin
                ? '/admin'
                : defaultPathForRole(resolved.role);
            setActiveView(targetView);
            if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
              window.history.replaceState({ view: targetView }, '', targetPath);
            }
          }
        } catch {
          if (!mounted) return;
          setTokenClaims({ admin: false, deliveryPartner: false });
          setClaimsReady(true);
        } finally {
          pendingLoginIntentRef.current = 'standard';
          pendingLoginRedirectRef.current = false;
        }
      } else {
        pendingLoginIntentRef.current = 'standard';
        pendingLoginRedirectRef.current = false;
        setTokenClaims({ admin: false, deliveryPartner: false });
        setClaimsReady(true);
        setUserProfile(null);
        setAddresses([]);
        setActiveAddressId(null);
        setOrders([]);
        setPartnerOrders([]);
        setAdminOrders([]);
        setAdminUsers([]);
        setAdminProofs([]);
        setSelectedOrderId(null);
        void refreshBackendAuthState(null);
        setActiveView('catalog');
        if (typeof window !== 'undefined') {
          const clean = window.location.pathname.replace(/\/+$/, '') || '/';
          if (
            clean.startsWith('/admin') ||
            clean === '/site-admin' ||
            clean.startsWith('/delivery') ||
            clean === '/partner'
          ) {
            setGuestMode(false);
            window.history.replaceState({ view: 'catalog' }, '', '/');
          }
        }
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  // Refresh Firebase ID token custom claims when tab regains focus
  useEffect(() => {
    if (!user) return;
    const handleRefreshIfStale = async () => {
      if (Date.now() - lastClaimRefreshRef.current < 60_000) return;
      try {
        const resolved = await resolveUserRoleFromClaims(user, true);
        lastClaimRefreshRef.current = Date.now();
        setTokenClaims(resolved.claims);
        await refreshBackendAuthState(user);
      } catch {
        // Non-fatal transient token refresh error
      }
    };
    const onFocus = () => {
      void handleRefreshIfStale();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user]);

  // Sync or create /users/{uid} profile on sign-in
  useEffect(() => {
    if (!authReady || !user) return;

    const userRef = doc(db, 'users', user.uid);
    let bootstrapAttempted = false;

    const unsub = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          const profile = snap.data() as UserProfile;
          const isAllowlistedAdmin =
            user.emailVerified && isAuthorizedAdminEmail(user.email);
          if (isAllowlistedAdmin && profile.role !== 'admin') {
            setUserProfile({ ...profile, role: 'admin' });
            void updateDoc(userRef, {
              role: 'admin',
              updatedAt: serverTimestamp(),
            })
              .then(() => {
                syncUserToRtdb({
                  ...profile,
                  role: 'admin',
                });
              })
              .catch(() => {
                // Non-fatal if Firestore rules/claims are pending deployment
              });
          } else {
            setUserProfile(profile);
            syncUserToRtdb(profile);
          }
        } else if (!bootstrapAttempted) {
          bootstrapAttempted = true;
          const isAllowlistedAdmin =
            user.emailVerified && isAuthorizedAdminEmail(user.email);
          const defaultRole: UserRole = isAllowlistedAdmin ? 'admin' : 'customer';
          const fallbackName = (
            user.displayName ||
            user.email?.split('@')[0] ||
            'TALBHI User'
          )
            .trim()
            .slice(0, 80);

          const buildProfilePayload = (role: UserRole) => ({
            id: user.uid,
            name: fallbackName || 'TALBHI User',
            email: (user.email || 'user@talbhi.app').slice(0, 160),
            role,
            vehicleLabel: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const newProfile = buildProfilePayload(defaultRole);
          void setDoc(userRef, newProfile)
            .then(() => {
              syncUserToRtdb({
                id: newProfile.id,
                name: newProfile.name,
                email: newProfile.email,
                role: defaultRole,
                vehicleLabel: '',
              });
            })
            .catch((err) => {
              const code = (err as { code?: string })?.code;
              if (defaultRole === 'admin' && code === 'permission-denied') {
                const fallbackProfile = buildProfilePayload('customer');
                void setDoc(userRef, fallbackProfile).catch((fallbackErr) => {
                  handleFirestoreError(fallbackErr, OperationType.CREATE, `users/${user.uid}`);
                });
                return;
              }
              handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
            });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  const refreshServerCatalogProducts = async () => {
    const list = await fetchServerCatalogProducts();
    setServerProducts(list);
  };

  // Public inventory, product catalog overrides, and site-wide messaging rules
  useEffect(() => {
    void refreshServerCatalogProducts();

    const unsubInventory = onSnapshot(
      collection(db, 'inventory'),
      (snapshot) => {
        const map: Record<string, number> = {};
        snapshot.docs.forEach((d) => {
          const data = d.data() as InventoryRecord;
          if (typeof data.stockCount === 'number') {
            map[data.productId || d.id] = data.stockCount;
          }
        });
        setInventoryById(map);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'inventory');
      }
    );

    const unsubProducts = onSnapshot(
      collection(db, 'products'),
      (snapshot) => {
        const list = snapshot.docs.map((d) => d.data() as Product);
        setFirestoreProducts(list);
      },
      () => {
        // Fallback smoothly to base catalog if /products has not been created yet
      }
    );

    let unsubRtdbProducts: (() => void) | null = null;
    if (rtdb) {
      const rtdbProdRef = ref(rtdb, 'products');
      const rtdbCb = onValue(
        rtdbProdRef,
        (snap) => {
          if (!snap.exists()) {
            setRtdbProducts([]);
            return;
          }
          const val = snap.val() as Record<string, Product>;
          setRtdbProducts(Object.values(val).filter((p) => p && typeof p.id === 'string'));
        },
        () => {
          // Non-fatal fallback
        }
      );
      unsubRtdbProducts = () => off(rtdbProdRef, 'value', rtdbCb);
    }

    const unsubMessagingConfig = onSnapshot(
      doc(db, 'siteConfig', 'messaging'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<SiteMessagingConfig>;
          setMessagingConfig({
            ...DEFAULT_SITE_MESSAGING_CONFIG,
            ...data,
            configId: 'messaging',
            predefinedMessages:
              Array.isArray(data.predefinedMessages) && data.predefinedMessages.length > 0
                ? data.predefinedMessages
                : DEFAULT_SITE_MESSAGING_CONFIG.predefinedMessages,
          });
        } else {
          setMessagingConfig(DEFAULT_SITE_MESSAGING_CONFIG);
        }
      },
      () => {
        setMessagingConfig(DEFAULT_SITE_MESSAGING_CONFIG);
      }
    );

    return () => {
      unsubInventory();
      unsubProducts();
      if (unsubRtdbProducts) unsubRtdbProducts();
      unsubMessagingConfig();
    };
  }, []);

  // Customer addresses & own orders listeners
  useEffect(() => {
    if (!authReady || !user) return;

    const addrQuery = query(collection(db, 'addresses'), where('userId', '==', user.uid));
    const unsubAddresses = onSnapshot(
      addrQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => d.data() as SavedAddress);
        list.sort((a, b) => {
          if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
          return a.addressId < b.addressId ? 1 : -1;
        });
        setAddresses(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'addresses');
      }
    );

    const ordersQuery = query(collection(db, 'orders'), where('userId', '==', user.uid));
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => d.data({ serverTimestamps: 'estimate' }) as OrderRecord
        );
        list.sort((a, b) => {
          const diff = toMillis(b.createdAt) - toMillis(a.createdAt);
          if (diff !== 0) return diff;
          return a.orderId < b.orderId ? 1 : -1;
        });
        setOrders(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );

    return () => {
      unsubAddresses();
      unsubOrders();
    };
  }, [authReady, user]);

  // Delivery Partner assigned orders listener
  useEffect(() => {
    if (!authReady || !user || activeRole !== 'delivery_partner') {
      setPartnerOrders([]);
      return;
    }

    const partnerQuery = query(
      collection(db, 'orders'),
      where('delivery_partner_id', '==', user.uid)
    );
    const unsubPartner = onSnapshot(
      partnerQuery,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => d.data({ serverTimestamps: 'estimate' }) as OrderRecord
        );
        list.sort((a, b) => {
          const diff = toMillis(b.createdAt) - toMillis(a.createdAt);
          if (diff !== 0) return diff;
          return a.orderId < b.orderId ? 1 : -1;
        });
        setPartnerOrders(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );

    return () => unsubPartner();
  }, [authReady, user, activeRole]);

  // Administrator listeners (only active when backend Admin session is verified)
  useEffect(() => {
    if (!authReady || !user || !isServerAdminVerified) {
      setAdminOrders([]);
      setAdminUsers([]);
      setAdminProofs([]);
      setAdminDataError(null);
      return;
    }

    let cancelled = false;
    let fallbackRequested = false;

    const sortOrders = (list: OrderRecord[]) => {
      list.sort((a, b) => {
        const diff = toMillis(b.createdAt) - toMillis(a.createdAt);
        if (diff !== 0) return diff;
        return a.orderId < b.orderId ? 1 : -1;
      });
      return list;
    };

    const loadAdminFallback = async () => {
      if (fallbackRequested || cancelled) return;
      fallbackRequested = true;
      try {
        const data = await fetchAdminDashboardData();
        if (cancelled) return;
        setAdminOrders(sortOrders([...data.orders]));
        setAdminUsers([...data.users].sort((a, b) => (a.name || '').localeCompare(b.name || '')));
        setAdminProofs(
          [...data.proofs].sort((a, b) => toMillis(b.uploaded_at) - toMillis(a.uploaded_at))
        );
        setAdminDataError(null);
      } catch {
        if (cancelled) return;
        setAdminDataError(
          'Firestore blocked loading all orders and customer profiles (permission-denied). Deploy the updated firestore.rules to database "ai-studio-a1113fc9-4aaf-4435-abb1-5d93f9b2f6a8" or provision the Firebase admin custom claim (admin=true) for your account, then click Refresh.'
        );
      }
    };

    const unsubAllOrders = onSnapshot(
      collection(db, 'orders'),
      (snapshot) => {
        const list = sortOrders(
          snapshot.docs.map(
            (d) => d.data({ serverTimestamps: 'estimate' }) as OrderRecord
          )
        );
        setAdminOrders(list);
        setAdminDataError(null);
      },
      (err) => {
        if ((err as { code?: string })?.code === 'permission-denied') {
          setAdminOrders([]);
          void loadAdminFallback();
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'orders');
      }
    );

    const unsubAllUsers = onSnapshot(
      collection(db, 'users'),
      (snapshot) => {
        const list = snapshot.docs.map((d) => d.data() as UserProfile);
        list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setAdminUsers(list);
      },
      (err) => {
        if ((err as { code?: string })?.code === 'permission-denied') {
          setAdminUsers([]);
          void loadAdminFallback();
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'users');
      }
    );

    const unsubAllProofs = onSnapshot(
      collection(db, 'deliveryProofs'),
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => d.data({ serverTimestamps: 'estimate' }) as DeliveryProofRecord
        );
        list.sort((a, b) => toMillis(b.uploaded_at) - toMillis(a.uploaded_at));
        setAdminProofs(list);
      },
      (err) => {
        if ((err as { code?: string })?.code === 'permission-denied') {
          setAdminProofs([]);
          void loadAdminFallback();
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'deliveryProofs');
      }
    );

    return () => {
      cancelled = true;
      unsubAllOrders();
      unsubAllUsers();
      unsubAllProofs();
    };
  }, [authReady, user, isServerAdminVerified, adminSyncNonce]);

  // Strict route guard: blocks /admin, /admin/studio, and /delivery even if manually entered
  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      if (activeView === 'admin' || activeView === 'admin_studio' || activeView === 'partner') {
        setGuestMode(false);
        setAuthError('Sign in to access your assigned portal.');
        setActiveView('catalog');
        if (typeof window !== 'undefined' && window.location.pathname !== '/') {
          window.history.replaceState({ view: 'catalog' }, '', '/');
        }
      }
      return;
    }

    if (!claimsReady) return;

    if ((activeView === 'admin' || activeView === 'admin_studio') && activeRole !== 'admin') {
      const targetView = defaultViewForRole(activeRole);
      const targetPath = defaultPathForRole(activeRole);
      setActiveView(targetView);
      if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
        window.history.replaceState({ view: targetView }, '', targetPath);
      }
      return;
    }

    if (activeView === 'partner' && activeRole !== 'delivery_partner') {
      const targetView = defaultViewForRole(activeRole);
      const targetPath = defaultPathForRole(activeRole);
      setActiveView(targetView);
      if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
        window.history.replaceState({ view: targetView }, '', targetPath);
      }
      return;
    }

    if (typeof window !== 'undefined') {
      const clean = window.location.pathname.replace(/\/+$/, '') || '/';
      if (clean === '/' || clean === '/partner') {
        const targetView = defaultViewForRole(activeRole);
        const targetPath = defaultPathForRole(activeRole);
        setActiveView(targetView);
        window.history.replaceState({ view: targetView }, '', targetPath);
      }
    }
  }, [authReady, claimsReady, user, activeRole, activeView]);

  const mergedOverrides = useMemo(() => {
    const byId = new Map<string, Product & { updatedAt?: unknown }>();
    const ingest = (list: Array<Product & { updatedAt?: unknown }>) => {
      for (const item of list) {
        if (!item?.id) continue;
        const prev = byId.get(item.id);
        if (!prev || toMillis(item.updatedAt) >= toMillis(prev.updatedAt)) {
          byId.set(item.id, item);
        }
      }
    };
    ingest(firestoreProducts as Array<Product & { updatedAt?: unknown }>);
    ingest(rtdbProducts as Array<Product & { updatedAt?: unknown }>);
    ingest(serverProducts as Array<Product & { updatedAt?: unknown }>);
    return Array.from(byId.values());
  }, [firestoreProducts, rtdbProducts, serverProducts]);

  const allManagedProducts = useMemo(
    () => mergeCatalogProducts(TALBHI_CATALOG, mergedOverrides, inventoryById),
    [mergedOverrides, inventoryById]
  );

  const syncedCart = useMemo(() => {
    const byId = new Map(allManagedProducts.map((p) => [p.id, p]));
    return cart.map((item) => {
      const latest = byId.get(item.product.id);
      return latest ? { ...item, product: latest } : item;
    });
  }, [cart, allManagedProducts]);

  const catalogWithStock = useMemo(
    () => allManagedProducts.filter((item) => item.isActive !== false),
    [allManagedProducts]
  );

  const stockById = useMemo(() => {
    const map: Record<string, number> = {};
    catalogWithStock.forEach((p) => {
      map[p.id] = p.stockCount;
    });
    return map;
  }, [catalogWithStock]);

  const selectedProduct = useMemo(
    () => catalogWithStock.find((p) => p.id === selectedProductId) || null,
    [catalogWithStock, selectedProductId]
  );

  const activeAddress = useMemo(() => {
    if (addresses.length === 0) return null;
    if (activeAddressId) {
      const matched = addresses.find((a) => a.addressId === activeAddressId);
      if (matched) return matched;
    }
    return addresses.find((a) => a.isDefault) || addresses[0];
  }, [addresses, activeAddressId]);

  const handleSignIn = async (intent: LoginPageMode = 'standard') => {
    setAuthError(null);
    setSigningIn(true);
    pendingLoginIntentRef.current = intent;
    pendingLoginRedirectRef.current = true;
    try {
      const provider = intent === 'admin' ? adminGoogleProvider : googleProvider;
      const cred = await signInWithPopup(auth, provider);
      const resolved = await resolveUserRoleFromClaims(cred.user, true);
      lastClaimRefreshRef.current = Date.now();

      if (intent === 'admin' && !resolved.claims.admin) {
        pendingLoginIntentRef.current = 'standard';
        pendingLoginRedirectRef.current = false;
        setGuestMode(false);
        setTokenClaims({ admin: false, deliveryPartner: false });
        setAdminSessionStatus(null);
        try {
          await logoutBackendSessions();
        } catch {
          // Proceed with Firebase sign-out even if cookie cleanup failed
        }
        await signOut(auth);
        setAuthError(
          'Access denied: This Google account does not have Administrator privileges. Use an authorized Admin account or switch to Account Sign-In.'
        );
        setSigningIn(false);
        return;
      }

      setGuestMode(false);
      setTokenClaims(resolved.claims);
      await refreshBackendAuthState(cred.user);
      setClaimsReady(true);

      const targetView =
        intent === 'admin' ? 'admin' : defaultViewForRole(resolved.role);
      const targetPath =
        intent === 'admin' ? '/admin' : defaultPathForRole(resolved.role);
      setActiveView(targetView);
      if (typeof window !== 'undefined') {
        window.history.replaceState({ view: targetView }, '', targetPath);
      }
    } catch (err) {
      pendingLoginIntentRef.current = 'standard';
      pendingLoginRedirectRef.current = false;
      const code = (err as { code?: string })?.code || '';
      const rawMessage = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        const portSuffix =
          typeof window !== 'undefined' && window.location.port ? `:${window.location.port}` : '';
        const localhostHint =
          host === '127.0.0.1'
            ? ` You can also open http://localhost${portSuffix} once "localhost" is authorized.`
            : '';
        setAuthError(
          `Domain "${host}" is not authorized in Firebase Authentication for project "sylvan-synapse-vdrm3". Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.${localhostHint}`
        );
      } else {
        setAuthError(rawMessage);
      }
    }
    setSigningIn(false);
  };

  const handleSignOut = async () => {
    setGuestMode(false);
    try {
      await logoutBackendSessions();
    } catch {
      // Proceed with Firebase sign-out even if cookie cleanup failed
    }
    setTokenClaims({ admin: false, deliveryPartner: false });
    setClaimsReady(true);
    setAdminOrders([]);
    setAdminUsers([]);
    setAdminProofs([]);
    setAdminSessionStatus(null);
    await signOut(auth);
    if (typeof window !== 'undefined') {
      window.history.replaceState({ view: 'catalog' }, '', '/');
    }
  };

  const handleAdminVerified = async () => {
    await refreshFirebaseIdTokenClaims();
    if (user) {
      const resolved = await resolveUserRoleFromClaims(user, true);
      setTokenClaims(resolved.claims);
      await refreshBackendAuthState(user);
      if (resolved.role === 'admin') {
        navigateToView('admin', true);
      } else {
        navigateToView(defaultViewForRole(resolved.role), true);
      }
    }
  };

  const handleAdminSessionEnded = () => {
    setAdminOrders([]);
    setAdminUsers([]);
    setAdminProofs([]);
    setAdminDataError(null);
    void refreshBackendAuthState(user);
  };

  const handleRetryAdminDataSync = async () => {
    if (!user) return;
    await refreshFirebaseIdTokenClaims();
    const resolved = await resolveUserRoleFromClaims(user, true);
    setTokenClaims(resolved.claims);
    await refreshBackendAuthState(user);
    setAdminSyncNonce((n) => n + 1);
  };

  const addToCart = (product: Product, qty = 1) => {
    const liveStock = stockById[product.id] ?? product.stockCount;
    if (liveStock <= 0) return;
    const cap = Math.min(10, liveStock);

    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id
            ? { ...i, quantity: Math.min(cap, i.quantity + qty) }
            : i
        );
      }
      return [...prev, { product, quantity: Math.min(cap, qty) }];
    });
  };

  const updateCartQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item;
          const liveStock = stockById[productId] ?? item.product.stockCount;
          const cap = Math.min(10, liveStock);
          return { ...item, quantity: Math.min(cap, item.quantity + delta) };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const removeCartItem = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const bagCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const activeOrder = useMemo(() => {
    if (orders.length === 0) return null;
    if (selectedOrderId) {
      const matched = orders.find((o) => o.orderId === selectedOrderId);
      if (matched) return matched;
    }
    return orders[0];
  }, [orders, selectedOrderId]);

  const handleOrderCreated = (newOrder: OrderRecord) => {
    setSelectedOrderId(newOrder.orderId);
    navigateToView('tracking');
  };

  const openNewAddressModal = () => {
    setEditingAddress(null);
    setAddressModalOpen(true);
  };

  const openEditAddressModal = (address: SavedAddress) => {
    setEditingAddress(address);
    setAddressModalOpen(true);
  };

  const selectedProductInBag = selectedProduct
    ? cart.find((c) => c.product.id === selectedProduct.id)?.quantity || 0
    : 0;

  const navItems = useMemo(() => {
    if (isAdminClaimVerified) {
      return [
        { id: 'admin' as AppView, label: 'Operations', short: 'Admin', icon: ShieldCheck },
        { id: 'admin_studio' as AppView, label: 'Site Studio', short: 'Studio', icon: SlidersHorizontal },
        { id: 'catalog' as AppView, label: 'Catalog', short: 'Catalog', icon: Store },
        { id: 'tracking' as AppView, label: 'Live Tracking', short: 'Track', icon: MapPin },
        { id: 'orders' as AppView, label: 'Orders', short: 'Orders', icon: Package },
      ];
    }
    if (activeRole === 'delivery_partner') {
      return [
        { id: 'partner' as AppView, label: 'Partner Dispatch', short: 'Dispatch', icon: Bike },
        { id: 'catalog' as AppView, label: 'Catalog', short: 'Catalog', icon: Store },
        { id: 'tracking' as AppView, label: 'Live Tracking', short: 'Track', icon: MapPin },
        { id: 'orders' as AppView, label: 'Orders', short: 'Orders', icon: Package },
      ];
    }
    return [
      { id: 'catalog' as AppView, label: 'Catalog', short: 'Catalog', icon: Store },
      { id: 'addresses' as AppView, label: 'Addresses', short: 'Addresses', icon: Home },
      { id: 'tracking' as AppView, label: 'Live Tracking', short: 'Track', icon: MapPin },
      { id: 'orders' as AppView, label: 'Orders', short: 'Orders', icon: Package },
    ];
  }, [activeRole, isAdminClaimVerified]);

  if (!authReady || (user && !claimsReady)) {
    return (
      <div className="min-h-screen bg-[#F8F7F4] dark:bg-[#111110] flex items-center justify-center">
        <span className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-100">
          TALBHI
        </span>
      </div>
    );
  }

  if (!user && !guestMode) {
    return (
      <>
        <CustomerLoginPage
          signingIn={signingIn}
          authError={authError}
          loginMode={loginMode}
          themePreference={themePreference}
          resolvedTheme={resolvedTheme}
          visualTheme={visualTheme}
          isThemeTransitioning={isThemeTransitioning}
          onChangeLoginMode={(mode) => {
            setAuthError(null);
            setLoginMode(mode);
          }}
          onChangeTheme={setThemePreference}
          onSignIn={handleSignIn}
          onBrowseAsGuest={() => {
            setAuthError(null);
            setGuestMode(true);
            setActiveView('catalog');
            if (typeof window !== 'undefined') {
              window.history.replaceState({ view: 'catalog' }, '', '/customer');
            }
          }}
        />
        <SoapFloodRim floodState={floodState} />
        <OfflineIndicator />
      </>
    );
  }

  const isAnyOverlayOpen = cartOpen || addressModalOpen || Boolean(selectedProduct);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F7F4] dark:bg-[#111110] text-[#141413] dark:text-stone-100 pb-mobile-nav md:pb-0 transition-colors">
      {quotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 dark:text-amber-100 hover:text-amber-800 dark:hover:text-white"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Top Bar Contract: Header */}
      <header className="sticky top-0 z-30 h-14 bg-[#F8F7F4]/95 dark:bg-[#111110]/95 backdrop-blur-md border-b border-stone-200/90 dark:border-stone-800">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-6">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() =>
              navigateToView(
                isAdminClaimVerified
                  ? 'admin'
                  : activeRole === 'delivery_partner'
                    ? 'partner'
                    : 'catalog'
              )
            }
            className="font-display text-xl font-bold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap shrink-0 text-left min-h-[40px] inline-flex items-center rounded-lg"
          >
            TALBHI
          </button>

          {/* Zone 2: Primary navigation links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600 dark:text-stone-400">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={activeView === item.id ? 'page' : undefined}
                onClick={() => navigateToView(item.id)}
                className={`min-h-[40px] py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeView === item.id
                    ? 'border-stone-900 dark:border-stone-100 text-stone-900 dark:text-stone-100 font-semibold'
                    : 'border-transparent hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              aria-label={`Open shopping bag (${bagCount} ${bagCount === 1 ? 'item' : 'items'})`}
              className="inline-flex items-center gap-2 min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-xl bg-stone-900 text-white hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Bag ({bagCount})</span>
            </button>
          </div>
        </div>
      </header>

      {/* Secondary Account, Role & Theme Strip */}
      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-2.5 sm:pt-3">
        <div className="bg-white/85 dark:bg-[#1A1918]/85 border border-stone-200/80 dark:border-stone-800 rounded-2xl px-3 py-1.5 sm:px-4 sm:py-2 flex items-center justify-between gap-2 text-xs text-stone-600 dark:text-stone-400">
          {user ? (
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <span className="truncate font-medium text-stone-800 dark:text-stone-200" title={user.email || undefined}>
                {user.email}
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 font-semibold text-[11px] whitespace-nowrap shrink-0">
                {ROLE_LABELS[activeRole]}
              </span>
              <button
                type="button"
                onClick={() => navigateToView('addresses')}
                className="hidden sm:inline-flex items-center gap-1 text-stone-700 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 hover:underline font-medium whitespace-nowrap shrink-0"
              >
                <span aria-hidden="true">·</span>
                <span>
                  {addresses.length} {addresses.length === 1 ? 'Address' : 'Addresses'}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="font-medium text-stone-700 dark:text-stone-300 truncate">Guest</span>
              {authError && (
                <span className="text-red-700 dark:text-red-400 truncate" title={authError}>
                  · {authError}
                </span>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <ThemeSwitcher
              preference={themePreference}
              resolvedTheme={resolvedTheme}
              visualTheme={visualTheme}
              isTransitioning={isThemeTransitioning}
              onChange={setThemePreference}
              compact
            />

            {user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                aria-label="Sign out"
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-xl text-stone-600 hover:text-stone-900 hover:bg-stone-100 dark:text-stone-300 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden xs:inline sm:inline">Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setGuestMode(false);
                  if (typeof window !== 'undefined') {
                    window.history.replaceState({ view: 'catalog' }, '', '/');
                  }
                  setActiveView('catalog');
                }}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-xl font-medium text-amber-800 hover:text-amber-950 hover:bg-amber-50 dark:text-amber-400 dark:hover:text-amber-300 dark:hover:bg-amber-950/40 transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <main className="flex-1">
        {activeView === 'catalog' && (
          <CatalogView
            products={catalogWithStock}
            cart={syncedCart}
            activeAddress={activeAddress}
            isSignedIn={Boolean(user)}
            messagingConfig={messagingConfig}
            onSelectProduct={(p) => setSelectedProductId(p.id)}
            onAddToCart={(p) => addToCart(p, 1)}
            onOpenAddressModal={openNewAddressModal}
            onGoToAddresses={() => navigateToView('addresses')}
            onSignIn={() => handleSignIn('standard')}
          />
        )}

        {activeView === 'addresses' && (
          <AddressBookView
            user={user}
            addresses={addresses}
            activeAddressId={activeAddress?.addressId || null}
            onSelectActiveAddress={(id) => setActiveAddressId(id)}
            onOpenNewAddress={openNewAddressModal}
            onEditAddress={openEditAddressModal}
            onSignIn={() => handleSignIn('standard')}
            onContinueToShop={() => navigateToView('catalog')}
          />
        )}

        {activeView === 'payment' && (
          <PaymentGatewayView
            items={syncedCart}
            stockById={stockById}
            user={user}
            activeAddress={activeAddress}
            addresses={addresses}
            onSelectAddress={(id) => setActiveAddressId(id)}
            onOpenNewAddress={openNewAddressModal}
            onEditAddress={openEditAddressModal}
            onClearCart={() => setCart([])}
            onSignIn={() => handleSignIn('standard')}
            onOrderCreated={handleOrderCreated}
            onBackToCart={() => {
              navigateToView('catalog');
              setCartOpen(true);
            }}
            onBackToCatalog={() => navigateToView('catalog')}
            onViewOrders={() => navigateToView('orders')}
          />
        )}

        {activeView === 'tracking' && (
          <LiveTrackingView
            order={activeOrder}
            currentUserUid={user?.uid || null}
            hasMapsApiKey={Boolean(GOOGLE_MAPS_API_KEY)}
            messagingConfig={messagingConfig}
            onBrowseCatalog={() => navigateToView('catalog')}
          />
        )}

        {activeView === 'orders' && (
          <OrdersHistoryView
            orders={orders}
            onTrackOrder={(id) => {
              setSelectedOrderId(id);
              navigateToView('tracking');
            }}
            onBrowseCatalog={() => navigateToView('catalog')}
          />
        )}

        {activeView === 'partner' && user && claimsReady && activeRole === 'delivery_partner' && userProfile && (
          <DeliveryPartnerDashboard
            currentUser={userProfile}
            assignedOrders={partnerOrders}
            messagingConfig={messagingConfig}
          />
        )}

        {(activeView === 'admin' || activeView === 'admin_studio') && isAdminClaimVerified && user && (
          isServerAdminVerified ? (
            activeView === 'admin_studio' ? (
              <SiteControlAdminDashboard
                currentUser={
                  userProfile || {
                    id: user.uid,
                    name: user.displayName || user.email?.split('@')[0] || 'Administrator',
                    email: user.email || '',
                    role: 'admin',
                  }
                }
                products={allManagedProducts}
                allOrders={adminOrders}
                messagingConfig={messagingConfig}
                onCatalogUpdated={() => void refreshServerCatalogProducts()}
                onOpenOperationsConsole={() => navigateToView('admin')}
                onPreviewStorefront={() => navigateToView('catalog')}
              />
            ) : (
              <AdminDashboard
                currentUser={
                  userProfile || {
                    id: user.uid,
                    name: user.displayName || user.email?.split('@')[0] || 'Administrator',
                    email: user.email || '',
                    role: 'admin',
                  }
                }
                products={allManagedProducts}
                allOrders={adminOrders}
                allUsers={adminUsers}
                allProofs={adminProofs}
                adminDataError={adminDataError}
                messagingConfig={messagingConfig}
                onCatalogUpdated={() => void refreshServerCatalogProducts()}
                onRetryAdminDataSync={handleRetryAdminDataSync}
                onAdminSessionEnded={handleAdminSessionEnded}
                onOpenSiteStudio={() => navigateToView('admin_studio')}
              />
            )
          ) : (
            <AdminAuthGate
              user={user}
              sessionStatus={adminSessionStatus}
              onVerified={handleAdminVerified}
              onReturnToCatalog={() => navigateToView('catalog', true)}
            />
          )
        )}
      </main>

      <footer className="border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1A1918] mt-8 sm:mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-stone-600 dark:text-stone-400">
          <div className="space-y-1 max-w-2xl">
            <p className="font-semibold text-stone-900 dark:text-stone-100">
              TALBHI · Express Tobacco Delivery &amp; Live Tracking
            </p>
            <p className="leading-relaxed">
              STATUTORY WARNING: Smoking causes cancer and heart disease. Packed fresh from climate-sealed humidors and delivered with live GPS tracking.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {isAdminClaimVerified && (
              <>
                <button
                  type="button"
                  onClick={() => navigateToView('admin')}
                  className="hover:text-stone-900 dark:hover:text-stone-100 underline underline-offset-4 whitespace-nowrap"
                >
                  Operations Console
                </button>
                <button
                  type="button"
                  onClick={() => navigateToView('admin_studio')}
                  className="hover:text-stone-900 dark:hover:text-stone-100 underline underline-offset-4 whitespace-nowrap"
                >
                  Site Studio
                </button>
              </>
            )}
            <p className="whitespace-nowrap">© {new Date().getFullYear()} TALBHI Courier Ltd.</p>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        aria-hidden={isAnyOverlayOpen}
        className={`md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe bg-white/95 dark:bg-[#1A1918]/95 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 shadow-[0_-4px_16px_rgba(20,20,19,0.06)] ${
          isAnyOverlayOpen ? 'pointer-events-none' : ''
        }`}
      >
        <div
          className={`h-[60px] px-1.5 grid ${
            navItems.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
          } items-center`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                tabIndex={isAnyOverlayOpen ? -1 : 0}
                aria-current={active ? 'page' : undefined}
                onClick={() => navigateToView(item.id)}
                className={`relative min-h-[48px] mx-0.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'bg-stone-100/90 dark:bg-stone-800/80 text-stone-900 dark:text-stone-100 font-semibold'
                    : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 w-6 h-0.5 rounded-full transition-opacity ${
                    active ? 'bg-amber-700 dark:bg-amber-400 opacity-100' : 'opacity-0'
                  }`}
                />
                <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
                <span className="text-[11px] leading-tight tracking-tight">{item.short}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <ProductDetailSheet
        product={selectedProduct}
        inBagCount={selectedProductInBag}
        onClose={() => setSelectedProductId(null)}
        onAddToCart={(p, q) => addToCart(p, q)}
      />

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        items={syncedCart}
        stockById={stockById}
        user={user}
        activeAddress={activeAddress}
        addresses={addresses}
        onSelectAddress={(id) => setActiveAddressId(id)}
        onOpenNewAddress={openNewAddressModal}
        onEditAddress={openEditAddressModal}
        onUpdateQty={updateCartQty}
        onRemoveItem={removeCartItem}
        onSignIn={handleSignIn}
        onProceedToCheckout={() => navigateToView('payment')}
      />

      <AddressFormModal
        open={addressModalOpen}
        onClose={() => {
          setAddressModalOpen(false);
          setEditingAddress(null);
        }}
        user={user}
        hasMapsApiKey={Boolean(GOOGLE_MAPS_API_KEY)}
        existingAddresses={addresses}
        editingAddress={editingAddress}
        onSignIn={handleSignIn}
        onSaved={(saved) => setActiveAddressId(saved.addressId)}
      />

      <SoapFloodRim floodState={floodState} />
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      {GOOGLE_MAPS_API_KEY ? (
        <APIProvider apiKey={GOOGLE_MAPS_API_KEY} language="en" region="IN">
          <TalbhiShell />
        </APIProvider>
      ) : (
        <TalbhiShell />
      )}
    </ErrorBoundary>
  );
}
