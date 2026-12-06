export type ProductCategory =
  | 'All'
  | 'Full Bold'
  | 'Menthol & Burst'
  | 'Clove & Kretek'
  | 'Slims';

export type BrandGroup = 'All' | 'Marlboro';

export type PriceBracket = 'all' | 'under_150' | '150_350' | 'over_350';
export type PackFilter = 'all' | '10_12' | '20';
export type SortOrder = 'featured' | 'price_asc' | 'price_desc';

export type UserRole = 'customer' | 'delivery_partner' | 'admin';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  vehicleLabel?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Product {
  id: string;
  name: string;
  brandName: string;
  brandLine: string;
  brandGroup: Exclude<BrandGroup, 'All'>;
  category: Exclude<ProductCategory, 'All'>;
  packSize: string;
  strengthLabel: string;
  nicotineMg: string;
  tarMg: string;
  price: number;
  imageUrl?: string;
  accentTone: string;
  description: string;
  tastingNotes: string;
  tag?: string;
  stockCount: number;
  isActive?: boolean;
}

export interface SiteMessagingConfig {
  configId: 'messaging';
  messagingEnabled: boolean;
  allowPartnerCustomText: boolean;
  panelTitle: string;
  customerReadOnlyNotice: string;
  predefinedMessages: string[];
  broadcastEnabled: boolean;
  broadcastTitle: string;
  broadcastBody: string;
  broadcastSenderLabel: string;
  updatedByUid?: string;
  updatedAt?: unknown;
}

export interface InventoryRecord {
  productId: string;
  stockCount: number;
  updatedAt?: unknown;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export type AddressLabel = 'Home' | 'Work' | 'Friends & Family' | 'Other';

export interface SavedAddress {
  addressId: string;
  userId: string;
  label: AddressLabel;
  customLabel: string;
  houseFlatNo: string;
  floor: string;
  apartmentRoadArea: string;
  landmark: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  receiverName: string;
  receiverPhone: string;
  deliveryInstructions: string;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type OrderStatus =
  | 'confirmed'
  | 'processing'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  // Legacy statuses kept for reading older records
  | 'packing'
  | 'dispatched'
  | 'en_route'
  | 'arriving';

export type PaymentMethod = 'card' | 'upi_instant' | 'cash_on_delivery';

export type PaymentStatus =
  | 'CREATED'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export interface PaymentTransactionSummary {
  paymentId: string;
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  amount: number;
  amountRupees: number;
  subtotal: number;
  exciseTax: number;
  deliveryFee: number;
  currency: 'INR';
  status: PaymentStatus;
  refundId?: string | null;
  failureReason?: string | null;
  createdAt: number;
  updatedAt: number;
  verifiedAt?: number | null;
  refundedAt?: number | null;
}

export interface OrderLineItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderItemRecord {
  id: string;
  order_id: string;
  customer_id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
}

export interface DeliveryProofRecord {
  id: string;
  order_id: string;
  customer_id: string;
  delivery_partner_id: string;
  image_url: string;
  uploaded_at?: unknown;
}

export interface OrderRecord {
  orderId: string;
  userId: string;
  customer_id?: string;
  delivery_partner_id?: string;
  customerName: string;
  receiverPhone: string;
  addressLabel: string;
  houseFlatNo: string;
  floor: string;
  landmark: string;
  deliveryAddress: string;
  deliveryInstructions: string;
  destinationLat: number;
  destinationLng: number;
  originLat: number;
  originLng: number;
  courierLat: number;
  courierLng: number;
  courierName: string;
  courierVehicle: string;
  itemsSummary: string;
  items: OrderLineItem[];
  subtotal: number;
  deliveryFee: number;
  exciseTax: number;
  total: number;
  total_amount?: number;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  paymentId?: string;
  razorpayOrderId?: string;
  customerUid?: string;
  deliveryPin: string;
  status: OrderStatus;
  progressPct: number;
  etaMinutes: number;
  reached_location?: boolean;
  proof_image_url?: string;
  proof_uploaded_at?: unknown;
  delivered_at?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ChatSenderRole = 'delivery_partner' | 'system' | 'customer' | 'courier';

export interface DeliveryMessage {
  id?: string;
  messageId: string;
  order_id?: string;
  orderId: string;
  userId: string;
  customer_id?: string;
  delivery_partner_id?: string;
  sender_id?: string;
  senderRole: ChatSenderRole;
  sender_role?: ChatSenderRole;
  senderName: string;
  body: string;
  message?: string;
  createdAt?: unknown;
  created_at?: unknown;
}

export interface AdminNoteRecord {
  orderId: string;
  note: string;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAt?: unknown;
}

export type AppView =
  | 'catalog'
  | 'addresses'
  | 'payment'
  | 'tracking'
  | 'orders'
  | 'partner'
  | 'admin'
  | 'admin_studio';
