'use client';
import { getWingslabApiUrl, getWingslabSocketUrl, getWingslabCustomerUrl, wingslabExternalServicesEnabled, hasRecentUserActivity, WINGSLAB_BUSINESS,
  restaurantOrderActionAllowed,
  restaurantOrderTargetStatus, CATEGORY_ICON_LIBRARY, CATEGORY_ICON_GROUPS, filterCategoryIcons } from '@sadel/shared';
import { createOrderSyncGate, createOrderActionFlight, mergeConfirmedOrder, reconcileOrders } from '../lib/order-sync';
import { OrderHistory } from '../components/sections/OrderHistory';
import { reviewQueueIds, sameReviewQueue, withoutReviewQueueOrder, type ReviewQueueInfo } from '../lib/review-queue';
import { scheduledPanelReviewMessage, type ScheduledPanelReview } from '../lib/scheduled-panel-review';
import {
  mexicoCityDateInputValue,
  mexicoCityTimeInputValue,
  mexicoCityWallTimeToDate,
} from '../lib/mexico-city-time';
import { AlertTriangle, ArrowRight, ArrowUpDown, Award, Banknote, Bike, CalendarDays, Check, ChefHat, ChevronDown, CircleDot, ClipboardList, Clock, CreditCard, Home as HomeIcon, Info, Layers, LayoutGrid, Loader2, Lock, LogOut, Mail, MapPin, Megaphone, MessageCircle, MessageSquareText, Minus, Moon, Package, Pencil, Phone, Plus, Printer, RefreshCw, RotateCcw, Search, Settings, ShoppingBag, SlidersHorizontal, Sparkles, Store, Tag, Trash2, Truck, User, Users, X } from 'lucide-react';
import redWordmark from '../assets/wingslab-wordmark-red.png';
import { SectionHeader } from '../components/SectionHeader';
import whiteWordmark from '../assets/wingslab-wordmark-white.png';
import { CategoryIcon } from '../components/CategoryIcon';
import { IncomingRouteDistance } from '../components/IncomingRouteDistance';
import { TicketDeliveryAssignment, useTicketDeliveryAssignment } from '../components/TicketDeliveryAssignment';
import { useOrderAssignments } from '../lib/use-order-assignments';
import { canAssignDriver, canReassignDriver, deliveryQrAvailability, type DeliveryAssignment } from '../lib/driver-assignment';
import { useReassignCapability } from '../lib/use-reassign-capability';
import { ReassignDriver } from '../components/sections/ReassignDriver';
import { ReleaseDriver } from '../components/sections/ReleaseDriver';
import { AssignDriver } from '../components/sections/AssignDriver';
import { DeliveryAssignmentChoice } from '../components/DeliveryAssignmentChoice';
import ManualReviewPanel from '../components/ManualReviewPanel';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { io } from 'socket.io-client';
import { installSocketRecovery } from '../../../shared/src/socket-recovery';
import { QRCodeSVG } from 'qrcode.react';
import {
  AuthResponse,
  AuthUser,
  ApiRequestError,
  clearStoredSession,
  logoutStoredSession,
  getRequestErrorMessage,
  isAuthRequestError,
  isTransientRequestError,
  setDefaultRefreshConfig,
  persistApiBase,
  persistStoredSession,
  readStoredSession,
  requestJson as legacyRequestJson,
  uploadMediaAsset,
  convertImageFileToDataUrl,
  preloadOnFirstInteraction,
  warmup,
  play,
  stopAll,
  getAudioState,
  installWarmupListeners,
  installVisibilityResumeListener,
  reset,
  waitForNativeBridge,
  revokeDevicePush,
  closeActiveWebNotifications,
  unsubscribeBrowserPush,
  saveStoredPushEndpoint,
  readStoredPushEndpoint,
  clearStoredPushEndpoint,
  flushPendingDeviceUnpair,
  finishPushRegistration,
  readPushBinding,
} from '@sadel/shared';

import { useForegroundPolling } from '../hooks/useForegroundPolling';
import { printHtmlString, NativePrintError } from '../utils/printHelper';
import { createPrintQueue } from '../lib/print-queue';
import { generateTicketHtml } from '../utils/ticketGenerator';
import { buildThermalTicket } from '../utils/thermalTicket';
import { THERMAL_PRINTER_KEY, PRINT_DOCUMENTS_KEY, parsePrintDocuments, selectedPrintDocuments } from '../lib/thermal-printer';
import { printThermalText } from '../lib/native';
import dynamic from 'next/dynamic';
import { SaDelLoader } from '../components/SaDelLoader';
import { DashboardSection } from '../components/sections/DashboardSection';
import { createRestaurantSessionV2Store } from '../../../shared/src/restaurant-session-v2-store';
import { createRestaurantSessionV2Ui, type RestaurantSessionV2View } from '../lib/restaurant-session-v2-ui';
import { createRestaurantSessionV2Socket } from '../lib/restaurant-session-v2-socket';
import { attachRestaurantSessionV2UiSocket } from '../lib/restaurant-session-v2-ui-socket';
import { RestaurantAuthenticatedTransportProvider, useRestaurantAuthenticatedTransport, useRestaurantRequestJson } from '../lib/restaurant-authenticated-context';
import { restaurantAuthenticatedJson, restaurantAuthenticatedRequest, type RestaurantAuthenticatedTransport } from '../lib/restaurant-authenticated-request';
import { registerRestaurantWebPushV2 } from '../lib/restaurant-web-push-v2';

// Las secciones pesadas se cargan al abrirlas. El dashboard inicial no se toca.
const CampaignsSection = dynamic(
  () => import('../components/sections/CampaignsSection').then((module) => module.CampaignsSection),
  { ssr: false }
);
const MenuContentSection = dynamic(
  () => import('../components/sections/MenuContentSection').then((module) => module.MenuContentSection),
  { ssr: false }
);
const CustomersSection = dynamic(
  () => import('../components/sections/CustomersSection').then((module) => module.CustomersSection),
  { ssr: false }
);
const LoyaltySection = dynamic(
  () => import('../components/sections/LoyaltySection').then((module) => module.LoyaltySection),
  { ssr: false }
);
const InPersonSalesSection = dynamic(
  () => import('../components/sections/InPersonSalesSection').then((module) => module.InPersonSalesSection),
  { ssr: false }
);
const SupportSection = dynamic(
  () => import('../components/sections/SupportSection').then((module) => module.SupportSection),
  { ssr: false }
);
const SettingsSection = dynamic(
  () => import('../components/sections/SettingsSection').then((module) => module.SettingsSection),
  { ssr: false }
);
const DriverAccounts = dynamic(
  () => import('../components/sections/DriverAccounts').then((module) => module.DriverAccounts),
  { ssr: false }
);
import PushEnableBanner from '../components/PushEnableBanner';
import { createPlacesSource } from '../lib/places';
import { ensureGoogleMapsScript } from '../lib/googleMaps';
import { isActiveOrderStatus, isOrderInPeriod, mexicoDayKey } from '../lib/order-visibility';
import { customerPhoneHref, formatCustomerAddress, formatCustomerName, formatCustomerPhone } from '../lib/order-contact';
import { useSharedClock } from '../lib/clock';
import {
  isNativePlatform,
  checkNativePushPermission,
  requestNativePushPermission,
  registerNativePush,
  onNativePushReceived,
  onNativeNotificationTap,
  nativeKeepAwake,
  nativeAllowSleep,
  nativeHaptic,
  stopNativeOrderAlarm,
  isNativeAppInBackground,
  setupAndroidBackButton,
  isNativeOrderAlarmRinging,
  readNativeFcmToken,
  clearNativeFcmToken,
  cancelDeliveredNativeNotifications,
} from '../lib/native';


/**
 * ¿El sonido de "pedido nuevo" lo está poniendo AHORA la app nativa
 * (Foreground Service) en lugar de esta página?
 *
 * No se decide por plataforma ni por la mera presencia del plugin: se pregunta
 * al nativo si la alarma está realmente sonando. Solo entonces se desactiva el
 * audio web para no duplicarlo. Si el plugin no está (APK antigua), falla la
 * consulta, o el push no llegó y el servicio no arrancó, la respuesta es
 * `false` y la web sigue sonando como alternativa, de modo que ningún pedido
 * nuevo se queda sin aviso. En navegador y PWA devuelve `false` al instante.
 */
const nativeAlarmHandlesSound = isNativeOrderAlarmRinging;

type OrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'READY'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'COMPLETED'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REJECTED';

type StoreCategoryItem = {
  id: string;
  name: string;
  icon: string;
  color?: string | null;
  keywords: string[];
  isActive: boolean;
  order: number;
};

type RestaurantProfile = {
  id: string;
  name: string;
  description: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  address: string;
  latitude?: number | null;
  longitude?: number | null;
  region: string;
  businessType?: string;
  status: string;
  statusReason?: string | null;
  isAcceptingOrders: boolean;
  isPaused: boolean;
  contactPhone: string;
  email: string;
  logo?: string | null;
  coverImage?: string | null;
  serviceFee?: number | null;
  deliveryFee?: number | null;
  deliveryRadius?: number | null;
  deliveryPricingModel?: string | null;
  deliveryBaseRate?: number | null;
  deliveryPerKmRate?: number | null;
  deliveryMinFee?: number | null;
  deliveryMaxFee?: number | null;
  maxCashOrder?: number | null;
  acceptsCash?: boolean | null;
  acceptsCard?: boolean | null;
  hasOwnDelivery: boolean;
  supportsNetworkDelivery?: boolean;
  pickupOnly?: boolean;
  autoOpenEnabled?: boolean;
  menuLayout?: 'cards' | 'list';
  minDeliveryTime: number;
  maxDeliveryTime: number;
  operatingHours?: OperatingHourItem[];
  stats?: {
    rating: number;
    reviewCount: number;
  } | null;
  storeCategories?: {
    category: StoreCategoryItem;
  }[];
  enableTicketPrinting?: boolean;
  instagram?: string | null;
  facebook?: string | null;
  tiktok?: string | null;
  featuredFlyer?: string | null;
  promoFreeDeliveryThreshold?: number | null;
  promoMinOrderAmount?: number | null;
  promoMinOrderPercent?: number | null;
};

type OperatingHourItem = {
  dayOfWeek: number;
  shiftIndex: number;
  openTime: string;
  closeTime: string;
  isClosed: boolean;
};

type OrderItem = {
  scheduledReview?: ScheduledPanelReview | null;
  reviewQueue?: { queued: boolean | null; position: number | null; eligible: boolean | null } | null;
  dailyCounter?: number | null;
  id: string;
  updatedAt?: string;
  orderReference: string;
  restaurantId?: string;
  supportRestaurantId?: string | null;
  isSupportRequested?: boolean;
  supportRequestedAt?: string | null;
  supportCount?: number;
  supportRejectionCount?: number;
  supportAttempts?: number;
  supportRestaurant?: {
    id: string;
    name: string;
    contactPhone?: string | null;
  };
  status: OrderStatus;
  totalAmount: number;
  subtotal?: number;
  taxAmount?: number;
  deliveryFee: number;
  serviceFee?: number;
  platformFee?: number;
  promoCode?: string | null;
  promoDiscountAmount?: number | null;
  paymentMethod?: string;
  paymentStatus?: 'PENDING' | 'COMPLETED' | 'FAILED';
  fulfillmentType?: 'DELIVERY' | 'PICKUP';
  hasPickupPin?: boolean;
  handoverPin?: string | null;
  handoverPinAttempts?: number;
  handoverPinUpdatedAt?: string | null;
  createdAt: string;
  deliveredAt?: string | null;
  completedAt?: string | null;
  estimatedDeliveryTime?: string;
  scheduledDeliveryAt?: string;
  scheduledDeliveryCustomerAcceptedAt?: string | null;
  preparationTimeMinutes?: number | null;
  preparationStartedAt?: string | null;
  preparationDeadlineAt?: string | null;
  cashPaymentConfirmedAt?: string | null;
  driverArrivedAt?: string | null;
  etaExtendedMinutes?: number;
  deliveryPreference?: 'NO_DOORBELL' | 'CALL_ON_ARRIVAL' | 'HONK_ON_ARRIVAL' | 'BEWARE_OF_DOG' | null;
  notes?: string | null;
  cancellationReason?: string | null;
  cancelledBy?: string | null;
  noDriversAvailable?: boolean;
  isAcceptedByDriver?: boolean;
  batchId?: string | null;
  deliverySequence?: number | null;
  deliveredByRestaurant?: boolean;
  address?: {
    latitude?: number | null;
    longitude?: number | null;
    street?: string | null;
    number?: string | null;
    apartment?: string | null;
    neighborhood?: string | null;
    city?: string | null;
    state?: string | null;
    zipCode?: string | null;
    country?: string | null;
    reference?: string | null;
  } | null;
  items?: Array<{
    id: string;
    quantity: number;
    specialInstructions?: string | null;
    sellBy?: string;
    weightG?: number | null;
    unitPrice?: number | null;
    product?: {
      id: string;
      name: string;
      image?: string | null;
    };
    options?: Array<{
      id: string;
      optionId: string;
      name: string;
      price: number;
    }>;
  }>;
  driver?: {
    id: string;
    user?: {
      id?: string;
      name?: string;
      phone?: string;
      profilePhoto?: string | null;
    };
  } | null;
  customer?: {
    user?: {
      name?: string;
      lastName?: string;
      phone?: string;
      profilePhoto?: string | null;
    };
  };
  restaurant?: {
    id: string;
    name: string;
    hasOwnDelivery: boolean;
  };
};

// Registros locales de demostración retirados de las vistas operativas.
function isRetiredLocalTestOrder(order: { id: string }) {
  return order.id === 'wl_order_pendiente' || order.id === 'wl_order_preparando';
}

type ProductOption = {
  id?: string;
  name: string;
  price: number;
  isAvailable?: boolean;
};

type ProductOptionGroup = {
  id?: string;
  name: string;
  minSelection: number;
  maxSelection: number;
  options: ProductOption[];
};

type ProductItem = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  discountPrice?: number | null;
  promoType?: 'MULTI_BUY' | null;
  promoBuyQuantity?: number | null;
  promoPayQuantity?: number | null;
  sellBy?: 'UNIT' | 'WEIGHT';
  unitPrice?: number | null;
  minWeightG?: number | null;
  maxWeightG?: number | null;
  stepWeightG?: number | null;
  weightPresets?: number[] | string | null;
  image?: string | null;
  images?: string[];
  imagePosition?: string | null;
  imageZoom?: number | null;
  isAdultOnly?: boolean;
  trackStock?: boolean;
  stock?: number | null;
  lowStockThreshold?: number | null;
  isAvailable: boolean;
  category?: {
    id?: string;
    name: string;
  };
  optionGroups?: ProductOptionGroup[];
};

function ThemeToggle({ darkMode, onToggle, compact = false }: {
  darkMode: boolean; onToggle: () => void; compact?: boolean;
}) {
  return (
    <button
      type="button"
      className="wl-admin-theme-toggle"
      role="switch"
      aria-checked={darkMode}
      aria-label="Modo oscuro"
      title={compact ? `Modo oscuro: ${darkMode ? 'activado' : 'desactivado'}` : undefined}
      onClick={onToggle}
    >
      <Moon aria-hidden="true" />
      <span>Modo oscuro</span>
      <span className="wl-admin-switch-track" aria-hidden="true"><i /></span>
    </button>
  );
}

/** Interruptor accesible: mismo riel que el modo oscuro, una sola definición visual. */
function Toggle({ checked, label, onClick, disabled = false, tone = 'red' }: {
  checked: boolean; label: string; onClick: () => void; disabled?: boolean; tone?: 'red' | 'emerald' | 'amber';
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`wl-admin-switch-btn is-${tone}`}
    >
      <span className="wl-admin-switch-track" aria-hidden="true"><i /></span>
    </button>
  );
}

type CategoryItem = {
  id: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  order: number;
};


type SuccessResponse<T> = {
  success: true;
  data: T;
};
type OrdersResponse = SuccessResponse<OrderItem[]> & { reviewQueue?: ReviewQueueInfo | null };

type ToastItem = {
  id: string;
  tone: 'info' | 'success' | 'error';
  title: string;
  message: string;
};

type RestaurantRetryAction =
  | {
    kind: 'order-action';
    orderId: string;
    actionKey: keyof typeof restaurantActionMap;
    label: string;
  };

type RestaurantPortalSection = 'dashboard' | 'orders' | 'store' | 'settings' | 'campaigns' | 'customers' | 'loyalty' | 'inperson' | 'menu-content' | 'support' | 'drivers';
type PreparationPresetMinutes = 10 | 15 | 20 | 30 | 45 | 60;
type StoreProfileDraft = {
  name: string;
  description: string;
  seoTitle: string;
  seoDescription: string;
  address: string;
  houseNumber: string;
  latitude: string;
  longitude: string;
  contactPhone: string;
  email: string;
  logo: string;
  coverImage: string;
  hasOwnDelivery: boolean;
  supportsNetworkDelivery: boolean;
  pickupOnly: boolean;
  minDeliveryTime: string;
  maxDeliveryTime: string;
  deliveryFee: string;
  serviceFee: string;
  deliveryRadius: string;
  deliveryPricingModel: 'fixed' | 'distance';
  deliveryBaseRate: string;
  deliveryPerKmRate: string;
  deliveryMinFee: string;
  deliveryMaxFee: string;
  maxCashOrder: string;
  acceptsCash: boolean;
  acceptsCard: boolean;
  storeCategories: string[];
  enableTicketPrinting: boolean;
  instagram: string;
  facebook: string;
  tiktok: string;
  promoFreeDeliveryThreshold: string;
  promoMinOrderAmount: string;
  promoMinOrderPercent: string;
};
type ProductDraft = {
  id?: string;
  categoryId: string;
  name: string;
  description: string;
  price: string;
  discountPrice?: string;
  promoType?: 'MULTI_BUY' | null;
  promoBuyQuantity?: string;
  promoPayQuantity?: string;
  sellBy: 'UNIT' | 'WEIGHT';
  unitPrice: string;
  minWeightG: string;
  maxWeightG: string;
  stepWeightG: string;
  weightPresets: number[];
  image: string;
  images: string[];
  imagePosition?: string;
  imageZoom?: number;
  isAdultOnly: boolean;
  trackStock: boolean;
  stock: string;
  lowStockThreshold: string;
  optionGroups?: ProductOptionGroup[];
};

function cloneOptionGroups(groups: ProductOptionGroup[]): ProductOptionGroup[] {
  return groups.map((group) => ({
    ...group,
    options: (group.options || []).map((option) => ({ ...option })),
  }));
}

const DEFAULT_WEIGHT_PRESETS = [250, 500, 1000];

function readWeightPresets(value: number[] | string | null | undefined, min: number, max: number): number[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = null;
    }
  }
  if (Array.isArray(parsed)) {
    const valid = parsed.filter((item): item is number => typeof item === 'number' && Number.isInteger(item) && item > 0);
    if (valid.length) return [...new Set(valid)].sort((a, b) => a - b);
  }
  return DEFAULT_WEIGHT_PRESETS.filter((weight) => weight >= min && weight <= max);
}

function buildEmptyProductDraft(
  categoryId: string,
  template?: {
    sellBy?: ProductDraft['sellBy'];
    unitPrice?: string;
    minWeightG?: string;
    maxWeightG?: string;
    stepWeightG?: string;
    weightPresets?: number[];
    imagePosition?: string;
    imageZoom?: number;
    isAdultOnly?: boolean;
    optionGroups?: ProductOptionGroup[];
  },
): ProductDraft {
  return {
    id: undefined,
    categoryId,
    name: '',
    description: '',
    price: '',
    discountPrice: '',
    promoType: null,
    promoBuyQuantity: '',
    promoPayQuantity: '',
    sellBy: template?.sellBy || 'UNIT',
    unitPrice: template?.unitPrice || '',
    minWeightG: template?.minWeightG || '100',
    maxWeightG: template?.maxWeightG || '5000',
    stepWeightG: template?.stepWeightG || '250',
    weightPresets: template?.weightPresets?.length ? [...template.weightPresets] : [...DEFAULT_WEIGHT_PRESETS],
    image: '',
    images: [],
    imagePosition: template?.imagePosition || '50% 50%',
    imageZoom: template?.imageZoom || 100,
    isAdultOnly: template?.isAdultOnly ?? false,
    trackStock: false,
    stock: '',
    lowStockThreshold: '5',
    optionGroups: template?.optionGroups ? cloneOptionGroups(template.optionGroups) : [],
  };
}

function validateProductConsistency(draft: ProductDraft): string | null {
  if (draft.name.trim().length < 2) return 'El nombre debe tener al menos 2 caracteres.';
  if (draft.description.trim().length < 5) return 'La descripción debe tener al menos 5 caracteres.';
  const price = Number(draft.price);
  const discountPrice = draft.discountPrice ? Number(draft.discountPrice) : null;
  const buy = draft.promoBuyQuantity ? Number(draft.promoBuyQuantity) : 0;
  const pay = draft.promoPayQuantity ? Number(draft.promoPayQuantity) : 0;
  const hasPromo = draft.promoType === 'MULTI_BUY';

  if (!Number.isFinite(price) || price <= 0) {
    return 'El precio debe ser un número mayor a cero.';
  }

  if (discountPrice != null) {
    if (!Number.isFinite(discountPrice) || discountPrice <= 0) {
      return 'El precio especial debe ser un número mayor a cero.';
    }
    if (discountPrice >= price) {
      return 'El precio especial debe ser menor al precio normal para que el descuento sea válido.';
    }
  }

  if (hasPromo) {
    if (!Number.isInteger(buy) || !Number.isInteger(pay) || buy <= 0 || pay <= 0) {
      return 'Indica cantidades enteras mayores a cero para la promoción.';
    }
    if (pay >= buy) {
      return 'La promoción no es válida: la cantidad a pagar debe ser menor a la cantidad a comprar (ej. comprar 2, pagar 1).';
    }
  }

  if (draft.sellBy === 'WEIGHT') {
    const min = Number(draft.minWeightG);
    const max = Number(draft.maxWeightG);
    const step = Number(draft.stepWeightG);

    if (!Number.isFinite(min) || min <= 0) {
      return 'Indica un peso mínimo válido (mayor a cero).';
    }
    if (!Number.isFinite(max) || max <= 0 || max <= min) {
      return 'El peso máximo debe ser mayor al mínimo.';
    }
    if (!Number.isFinite(step) || step <= 0) {
      return 'Indica un incremento de peso válido (mayor a cero).';
    }

    const presets = draft.weightPresets || [];
    for (const preset of presets) {
      if (!Number.isFinite(preset) || preset <= 0) {
        return 'Los accesos rápidos deben ser pesos válidos (mayores a cero).';
      }
      if (preset < min || preset > max) {
        return `El acceso rápido ${formatWeight(preset)} está fuera del rango permitido (${formatWeight(min)} – ${formatWeight(max)}).`;
      }
    }
  }

  for (const group of draft.optionGroups || []) {
    if (!group.name.trim()) return 'Escribe el nombre de cada grupo de opciones.';
    if (!Number.isInteger(group.minSelection) || !Number.isInteger(group.maxSelection) || group.minSelection < 0 || group.maxSelection < 1 || group.minSelection > group.maxSelection) {
      return 'Revisa el mínimo y máximo de selección de cada grupo.';
    }
    if (!group.options.length || group.options.some((option) => !option.name.trim() || !Number.isFinite(option.price) || option.price < 0)) {
      return 'Cada grupo necesita opciones con nombre y precio válido.';
    }
  }

  return null;
}

import {
  type ImportFieldKey,
  IMPORT_FIELD_LABELS,
  IMPORT_FIELD_ORDER,
  type CsvDelimiter,
  guessCsvDelimiter,
  parseCsvRows,
  detectCsvHeaderRow,
  autoMapImportColumns,
  parseImportPrice,
  parseImportModifiers,
  type ImportedOptionGroup,
  isValidHttpUrl,
  resolveSellBy,
  isRecognizedSellBy,
} from '../utils/csvImport';

const IMPORT_AI_PROMPT = `Analiza el menú proporcionado y genera una tabla para importar en WingsLab. Devuelve solo texto sin bloques de código, con columnas separadas por tabulaciones: nombre, precio, categoría, tipo, descripción, modificadores. Una fila por producto. Usa pieza o kg para tipo; el precio de kg es por kilogramo. La columna modificadores es opcional y queda vacía si el producto no tiene opciones. Formato de cada grupo: Nombre [mínimo-máximo]: Opción ($0) | Otra opción ($15). Separa grupos con punto y coma. Ejemplo: Salsa [1-1]: Verde ($0) | Roja ($0); Extras [0-2]: Queso ($15) | Tocino ($20). Usa punto decimal y precio adicional explícito en cada opción. El máximo no debe superar el número de opciones. No uses los caracteres ; | [ ] : en nombres de grupos ni ; | ( ) [ ] en nombres de opciones. No inventes productos, precios, opciones ni reglas; si falta información, solicita aclaración antes de generar la tabla.`;

// Logs de depuración: solo con ?debug en la URL para mantener la consola limpia en producción.
function isDebugEnabled(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');
}
function debugLog(...args: unknown[]): void {
  if (isDebugEnabled()) {
    // eslint-disable-next-line no-console
    console.log(...args);
  }
}

function isWingslabImage(value: string): boolean {
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  try {
    return ['http://127.0.0.1:3101', 'http://127.0.0.1:3102'].includes(new URL(value).origin);
  } catch { return false; }
}
const defaultApiBase = getWingslabApiUrl();
function getCanonicalCustomerUrl(): string {
  return getWingslabCustomerUrl();
}

function getCustomerOrigin(): string {
  return getCanonicalCustomerUrl();
}

/**
 * Origen de la app del comensal. El backend entrega la URL canónica en el
 * payload del QR (campo `url`); esta función es SOLO un fallback para
 * desarrollo/localhost o cuando el backend aun no la provee.
 */
function resolveCustomerOrigin(): string {
  const customerUrl = process.env.NEXT_PUBLIC_CUSTOMER_URL;
  if (customerUrl && !customerUrl.includes('.vercel.app')) return customerUrl;
  const guessed = getCustomerOrigin();
  if (guessed && !guessed.includes('.vercel.app')) return guessed;
  // Devolvemos el origen canónico de producción. NUNCA usamos el host actual
  // del panel (puede ser un preview de Vercel o el subdominio del panel).
  return getCanonicalCustomerUrl();
}
const storageKey = 'sadel.restaurant';
const orderAlertSoundPreferenceKey = `${storageKey}.orderAlertSoundEnabled`;
const preparationTimePresets: Array<{
  value: PreparationPresetMinutes;
  label: string;
  description: string;
}> = [
    { value: 10, label: '10 min', description: 'Pedidos rapidos y flujo ligero.' },
    { value: 15, label: '15 min', description: 'Tiempo recomendado para operacion normal.' },
    { value: 20, label: '20 min', description: 'Carga media o pedido con varios productos.' },
    { value: 30, label: '30 min', description: 'Pedido grande o cocina con alta demanda.' },
    { value: 45, label: '45 min', description: 'Volumen muy alto o platillos complejos.' },
    { value: 60, label: '1 h', description: 'Pico extremo de operaciones.' },
  ];
const orderStatusOptions: Array<{ label: string; value: 'ACTIVE' | 'REJECTED' | 'CANCELLED' | 'DELIVERED' | 'COMPLETED' }> = [
  { label: 'Activas', value: 'ACTIVE' },
  { label: 'Entregados / Recogidos', value: 'DELIVERED' },
  { label: 'Rechazados', value: 'REJECTED' },
  { label: 'Cancelados', value: 'CANCELLED' },
];
type OrdersQuickFilter = 'ALL' | 'PREPARING' | 'READY' | 'DELIVERY';
const orderQuickFilterLabels: Record<Exclude<OrdersQuickFilter, 'ALL'>, string> = {
  PREPARING: 'Por preparar',
  READY: 'Listas',
  DELIVERY: 'En entrega',
};
const orderQuickFilterStatuses: Record<Exclude<OrdersQuickFilter, 'ALL'>, readonly string[]> = {
  PREPARING: ['PENDING', 'CONFIRMED', 'PREPARING'],
  READY: ['READY'],
  DELIVERY: ['PICKED_UP', 'IN_TRANSIT'],
};
const completedOrderStatuses = ['DELIVERED', 'COMPLETED'] as const;

/**
 * Worker que reenvía un tick cada 3 s para el bucle de alarma web.
 *
 * Va en un Worker (y no en un `setInterval`) porque los navegadores recortan los
 * temporizadores de las pestañas en segundo plano; así el aviso de "pedido
 * nuevo" sigue sonando aunque el panel esté en otra pestaña o minimizado.
 * En la APK este bucle solo se monta cuando la alarma nativa NO está sonando.
 */
const ORDER_ALERT_REPEAT_WORKER = `
  let interval;
  self.onmessage = function(e) {
    if (e.data === 'start') {
      interval = setInterval(() => self.postMessage('tick'), 3000);
    } else if (e.data === 'stop') {
      clearInterval(interval);
    }
  };
`;

let orderAlertRepeatWorker: Worker | null = null;
let orderAlertRepeatUrl: string | null = null;
let orderAlertRepeatTimer: ReturnType<typeof setInterval> | null = null;

/** Arranca (o rearranca) el bucle de repetición del aviso de pedido nuevo. */
function startWebRepeatAlarm(tick: () => void): void {
  stopWebRepeatAlarm();
  if (typeof window === 'undefined') return;
  const fallback = () => {
    stopWebRepeatAlarm();
    orderAlertRepeatTimer = setInterval(tick, 3000);
  };
  if (typeof Worker === 'undefined') return fallback();
  try {
    orderAlertRepeatUrl = URL.createObjectURL(
      new Blob([ORDER_ALERT_REPEAT_WORKER], { type: 'application/javascript' }),
    );
    const worker = new Worker(orderAlertRepeatUrl);
    worker.onmessage = () => tick();
    orderAlertRepeatWorker = worker;
    worker.onerror = () => { if (orderAlertRepeatWorker === worker) fallback(); };
    worker.postMessage('start');
  } catch {
    fallback();
  }
}

/** Detiene el bucle y libera su Blob URL. Seguro de llamar aunque no exista. */
function stopWebRepeatAlarm(): void {
  if (orderAlertRepeatTimer !== null) clearInterval(orderAlertRepeatTimer);
  orderAlertRepeatTimer = null;
  try {
    orderAlertRepeatWorker?.postMessage('stop');
    orderAlertRepeatWorker?.terminate();
  } catch {
    /* noop */
  }
  orderAlertRepeatWorker = null;
  if (orderAlertRepeatUrl) {
    URL.revokeObjectURL(orderAlertRepeatUrl);
    orderAlertRepeatUrl = null;
  }
}

const liveEvents = [
  'order:created',
  'order:accepted',
  'order:rejected',
  'order:preparing',
  'order:ready',
  'order:delivery-assigned',
  'order:driver-arrived',
  'order:driver-location',
  'order:driver-accepted',
  'order:driver-rejected',
  'order:driver-auto-unassigned',
  'order:picked-up',
  'order:in-transit',
  'order:eta-updated',
  'order:delivered',
  'order:no-drivers-available',
  'order:driver-arrived-restaurant',
  'order:queue-next',
  'order:schedule-accepted',
  'order:schedule-rejected',
] as const;


const weekDayOptions = [
  { dayOfWeek: 0, label: 'Domingo' },
  { dayOfWeek: 1, label: 'Lunes' },
  { dayOfWeek: 2, label: 'Martes' },
  { dayOfWeek: 3, label: 'Miercoles' },
  { dayOfWeek: 4, label: 'Jueves' },
  { dayOfWeek: 5, label: 'Viernes' },
  { dayOfWeek: 6, label: 'Sabado' },
] as const;

function buildDefaultOperatingHours(): OperatingHourItem[] {
  return weekDayOptions.map((item) => ({
    dayOfWeek: item.dayOfWeek,
    shiftIndex: 0,
    openTime: '09:00',
    closeTime: '18:00',
    isClosed: item.dayOfWeek === 0,
  }));
}

function normalizeOperatingHours(items?: OperatingHourItem[]): OperatingHourItem[] {
  const defaults = buildDefaultOperatingHours();

  if (!items?.length) {
    return defaults;
  }

  return items
    .map((item, index) => ({
      dayOfWeek: item.dayOfWeek,
      shiftIndex: typeof item.shiftIndex === 'number' ? item.shiftIndex : index,
      openTime: item.openTime || '09:00',
      closeTime: item.closeTime || '18:00',
      isClosed: item.isClosed ?? false,
    }))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.shiftIndex - b.shiftIndex);
}

const restaurantActionMap: Record<
  string,
  {
    path: string;
    label: string;
    successMessage: string;
  }
> = {
  accept: {
    path: 'aceptar',
    label: 'Aceptar pedido',
    successMessage: 'Pedido aceptado y tablero sincronizado.',
  },
  reject: {
    path: 'rechazar',
    label: 'Rechazar pedido',
    successMessage: 'Pedido rechazado y tablero sincronizado.',
  },
  ready: {
    path: 'listo',
    label: 'Marcar listo',
    successMessage: 'Pedido marcado como listo.',
  },
  asumirReparto: {
    path: 'asumir-reparto',
    label: 'Generar QR de reparto',
    successMessage: 'QR listo. El repartidor debe confirmar la recogida.',
  },
  quitarRepartidor: {
    path: 'quitar-repartidor',
    label: 'Quitar repartidor',
    successMessage: 'Se ha desvinculado al repartidor del pedido.',
  },
  delivered: {
    path: 'entregado',
    label: 'Marcar entregado',
    successMessage: 'Pedido entregado con exito.',
  },
  handover: {
    path: 'handover',
    label: 'Confirmar entrega',
    successMessage: 'Pedido entregado al repartidor exitosamente.',
  },
  cancel: {
    path: 'cancelar',
    label: 'Cancelar pedido',
    successMessage: 'Pedido cancelado exitosamente.',
  },
  solicitarApoyo: {
    path: 'solicitar-apoyo',
    label: 'Pedir apoyo a red',
    successMessage: 'Solicitud de apoyo enviada a restaurantes cercanos.',
  },
  iniciarEntrega: {
    path: 'iniciar-entrega',
    label: 'Ir a entregar',
    successMessage: 'Has iniciado la entrega del pedido.',
  },
  confirmarPagoEfectivo: {
    path: 'confirmar-pago-efectivo',
    label: 'Confirmar pago en efectivo',
    successMessage: 'Pago en efectivo confirmado. El repartidor ya puede salir.',
  },
  marcarRecogido: {
    path: 'marcar-recogido',
    label: 'Marcar como recogido',
    successMessage: 'Pedido marcado como recogido por el cliente.',
  },
} as const;

function triggerHaptic(pattern: number | number[] = 10) {
  if (typeof window === 'undefined') return;
  if (isNativePlatform()) {
    nativeHaptic(pattern);
    return;
  }
  if (navigator.vibrate) {
    navigator.vibrate(pattern);
  }
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}


// Tabs de configuración del restaurante (definidas a nivel de módulo)
const settingsTabs = [
  { key: 'perfil',
    icon: (<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0H5m14 0h2m-2 0h-2M5 21H3m2 0h2m0-16h6m-6 4h6m-6 4h4" /></svg>),
    label: 'Perfil público', desc: 'Identidad y datos de contacto' },
  { key: 'ubicacion',
    icon: (<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" /></svg>),
    label: 'Ubicación', desc: 'Dirección y mapa' },
  { key: 'entrega',
    icon: (<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h1m8-1a1 1 0 01-1 1H9m4-1V8a1 1 0 011-1h2.586a1 1 0 01.707.293l3.414 3.414a1 1 0 01.293.707V16a1 1 0 01-1 1h-1m-6-1a1 1 0 001 1h1M5 17a2 2 0 104 0m-4 0a2 2 0 114 0m6 0a2 2 0 104 0m-4 0a2 2 0 114 0" /></svg>),
    label: 'Entrega', desc: 'Modalidad, tiempos y costos' },
  { key: 'horarios',
    icon: (<Clock className="w-4 h-4" strokeWidth={1.8} />),
    label: 'Horarios', desc: 'Días y horas de servicio' },
  { key: 'pagos',
    icon: (<Mail className="w-4 h-4" strokeWidth={1.8} />),
    label: 'Métodos de pago', desc: 'Efectivo y tarjeta' },
  { key: 'seguridad',
    icon: (<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>),
    label: 'Seguridad', desc: 'Contraseña y acceso' },
  { key: 'preferencias',
    icon: (<svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>),
    label: 'Preferencias', desc: 'Alertas y panel' },
  { key: 'cupones',
    icon: (<Tag className="w-4 h-4" strokeWidth={1.8} />),
    label: 'Cupones', desc: 'Códigos y descuentos' },
];


function parseStoreNotes(notes?: string | null): string | null {
  if (!notes) return null;
  let parsed = notes;
  if (parsed.includes('Repartidor:')) {
    parsed = parsed.split('Repartidor:')[0];
  }
  if (parsed.startsWith('Tienda:')) {
    parsed = parsed.replace('Tienda:', '');
  }
  // Remove internal support markers if any
  parsed = parsed.replace(/\[ApoyoId:[^\]]+\]/g, '');
  parsed = parsed.trim();
  return parsed || null;
}

function getRestaurantCollectionAmount(
  order: OrderItem,
  profile?: { id?: string; hasOwnDelivery?: boolean } | null
): number {
  if (order.supportRestaurantId && profile?.id && order.restaurantId !== profile.id) {
    return order.deliveryFee || 0;
  }
  if (order.deliveredByRestaurant || (order.restaurant?.hasOwnDelivery ?? profile?.hasOwnDelivery ?? true)) {
    return order.totalAmount;
  }
  return order.totalAmount - (order.deliveryFee || 0);
}

function incrementRef(ref: { current: number }): void {
  ref.current += 1;
}

// Solo una compilación explícita habilita la pantalla aislada de validación.
const restaurantSessionV2Enabled = process.env.NEXT_PUBLIC_RESTAURANT_SESSION_V2 === 'true';
// Panel V2 listo para prueba controlada. Requiere el flag de compilación
// NEXT_PUBLIC_RESTAURANT_SESSION_V2=true; la ruta legacy sigue siendo la
// predeterminada.
const restaurantSessionV2PanelReady = true;
// Web Push V2 usa una operación durable y fenced por sesión en el backend.

export default function Home() {
  return restaurantSessionV2Enabled ? <RestaurantSessionV2Validation /> : <LegacyHome />;
}

function RestaurantSessionV2Validation() {
  const uiRef = useRef<ReturnType<typeof createRestaurantSessionV2Ui> | null>(null);
  const storeRef = useRef<ReturnType<typeof createRestaurantSessionV2Store> | null>(null);
  const [session, setSession] = useState<RestaurantSessionV2View | null>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const boundTransport = useMemo(
    () => session && uiRef.current ? uiRef.current.forGeneration(session.generation) : undefined,
    [session?.generation, ready],
  );

  useEffect(() => {
    let unsubscribe = () => {};
    let onStorage: ((event: StorageEvent) => void) | undefined;
    try {
      const store = createRestaurantSessionV2Store({
        storage: window.localStorage, locks: navigator.locks, crypto: window.crypto,
      });
      const ui = createRestaurantSessionV2Ui({ apiBase: defaultApiBase, store, fetch: window.fetch.bind(window) });
      uiRef.current = ui;
      storeRef.current = store;
      unsubscribe = ui.subscribe(setSession);
      onStorage = event => {
        try { ui.onStorage(event); }
        catch { setUnavailable(true); }
      };
      window.addEventListener('storage', onStorage);
      ui.synchronize();
    } catch {
      setUnavailable(true);
    } finally {
      setReady(true);
    }
    return () => {
      unsubscribe();
      if (onStorage) window.removeEventListener('storage', onStorage);
      uiRef.current = null;
      storeRef.current = null;
    };
  }, []);

  if (!ready) return <SaDelLoader fullScreen />;
  if (unavailable || (session && !restaurantSessionV2PanelReady)) {
    return <main role="status">Modo de validación no disponible</main>;
  }
  if (session && uiRef.current && storeRef.current && boundTransport) {
    return (
      <RestaurantAuthenticatedTransportProvider value={boundTransport}>
        <LegacyHome key={session.generation} v2={{ ui: uiRef.current, store: storeRef.current, session }} />
      </RestaurantAuthenticatedTransportProvider>
    );
  }
  // Sin sesión V2 se monta el panel real: muestra su login de siempre, pero
  // la autenticación se resuelve con el store V2 mediante esta función.
  return <LegacyHome v2Login={uiRef.current ? (p, w) => uiRef.current!.login(p, w) : undefined} />;
}

function LegacyHome({ v2, v2Login }: {
  v2?: { ui: ReturnType<typeof createRestaurantSessionV2Ui>; store: ReturnType<typeof createRestaurantSessionV2Store>; session: RestaurantSessionV2View };
  v2Login?: (phone: string, password: string) => Promise<RestaurantSessionV2View | null>;
} = {}) {
  const requestJson = useRestaurantRequestJson();
  const authenticatedTransport = useRestaurantAuthenticatedTransport();
  const captureSessionGuard = () => {
    if (!v2) return () => true;
    const generation = v2.session.generation;
    return () => {
      try { return v2.ui.isCurrent(generation); }
      catch { return false; }
    };
  };
  const [apiBase, setApiBase] = useState(defaultApiBase);
  const [token, setToken] = useState(v2?.session.token || '');
  const [refreshToken, setRefreshToken] = useState('');
  const [checkingAuth, setCheckingAuth] = useState(!v2);
  const settingsMapRef = useRef<any>(null);
  const settingsMarkerRef = useRef<any>(null);
  const settingsGeocodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsGeocodeSeqRef = useRef(0);
  const ignoreAddressSearchRef = useRef(false);
  const addressSearchSourceRef = useRef<ReturnType<typeof createPlacesSource> | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<any[]>([]);
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [showPromoModal, setShowPromoModal] = useState(false);
  const [promoImageUrl, setPromoImageUrl] = useState('');
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(() => v2 ? v2.session.usuario as unknown as AuthUser : null);
  // Imagen de bienvenida configurable por administración; si no hay, se usa la foto local.
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const runOrderActionRef = useRef(runOrderAction);
  runOrderActionRef.current = runOrderAction;
  useEffect(() => {
    try { setSidebarCollapsed(localStorage.getItem('wingslab.restaurant.sidebarCollapsed') === 'true'); } catch {}
  }, []);
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { localStorage.setItem('wingslab.restaurant.sidebarCollapsed', String(next)); } catch {}
  };
  useEffect(() => {
    if (!isMobileNavOpen) return;
    const opener = document.querySelector<HTMLButtonElement>('[aria-label="Abrir menu"]');
    document.querySelector<HTMLButtonElement>('[aria-label="Cerrar menu"]')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setIsMobileNavOpen(false); return; }
      if (event.key !== 'Tab') return;
      const focusable = [...document.querySelectorAll<HTMLButtonElement>('#wl-mobile-navigation button:not(:disabled)')].filter(button => button.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); opener?.focus(); };
  }, [isMobileNavOpen]);
  const [loading, setLoading] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const telefonoValido = /^\d{10}$/.test(phone);
  const contrasenaValida = password.length >= 6;
  const telefonoError = !phone ? '' : telefonoValido ? '' : 'El teléfono debe tener 10 dígitos.';
  const contrasenaError = !password.trim() ? '' : contrasenaValida ? '' : 'La contraseña debe tener al menos 6 caracteres.';
  const puedeEnviar = Boolean(phone.trim()) && Boolean(password.trim()) && telefonoValido && contrasenaValida;
  const [error, setError] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [profile, setProfile] = useState<RestaurantProfile | null>(null);
  const [profileLoadState, setProfileLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [platformCategories, setPlatformCategories] = useState<StoreCategoryItem[]>([]);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [orderSyncError, setOrderSyncError] = useState('');
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const refreshOrdersFlightRef = useRef(false);
  const ordersLoadFlightRef = useRef<Promise<boolean> | null>(null);
  const ordersRequestFlightRef = useRef<Promise<OrdersResponse> | null>(null);
  const dashboardLoadInFlightRef = useRef(false);
  const ordersSyncGateRef = useRef(createOrderSyncGate());
  const orderActionFlightRef = useRef(createOrderActionFlight());
  const uncertainOrderIdsRef = useRef(new Set<string>());
  const [supportNotifyByOrder, setSupportNotifyByOrder] = useState<Record<string, { attemptsLeft: number; exhausted: boolean }>>({});
  const [supportAliadoNamesByOrder, setSupportAliadoNamesByOrder] = useState<Record<string, string>>({});
  const [supportCountdownNow, setSupportCountdownNow] = useState(() => Date.now());
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [categoryOrderDraft, setCategoryOrderDraft] = useState<CategoryItem[] | null>(null);
  const [savingCategoryOrder, setSavingCategoryOrder] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryItem | null>(null);
  const [categoryNameDraft, setCategoryNameDraft] = useState('');
  const [savingCategoryName, setSavingCategoryName] = useState(false);
  const [driverArrivedOrders, setDriverArrivedOrders] = useState<Record<string, boolean>>({});
  const [driverContactOpen, setDriverContactOpen] = useState<Record<string, boolean>>({});

  const [showMenuPreview, setShowMenuPreview] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<'ACTIVE' | 'REJECTED' | 'CANCELLED' | 'DELIVERED' | 'COMPLETED'>('ACTIVE');
  const [ordersSearch, setOrdersSearch] = useState('');
  const [ordersFulfillment, setOrdersFulfillment] = useState<'ALL' | 'DELIVERY' | 'PICKUP'>('ALL');
  const [ordersPeriod, setOrdersPeriod] = useState<'today' | 'week' | 'month'>('today');
  const [ordersQuickFilter, setOrdersQuickFilter] = useState<OrdersQuickFilter>('ALL');
  const [activeActionKey, setActiveActionKey] = useState<string | null>(null);
  const [showLogoutWarningModal, setShowLogoutWarningModal] = useState(false);
  const [logoutCloseError, setLogoutCloseError] = useState('');
  const [activeSection, setActiveSection] = useState<RestaurantPortalSection>('dashboard');
  const [selectedOrderForTicket, setSelectedOrderForTicket] = useState<OrderItem | null>(null);
  // Alias compartido con OrdersSection: solo existe un detalle de pedido.
  const orderModalId = selectedOrderForTicket?.id;
  const [selectedOrderForEtaExtension, setSelectedOrderForEtaExtension] = useState<OrderItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [cancelConfirmOrder, setCancelConfirmOrder] = useState<OrderItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOrderProcessing, setCancelOrderProcessing] = useState(false);
  const cancelOrderProcessingRef = useRef(false);

  useEffect(() => {
    if (selectedOrderForEtaExtension) {
      setRescheduleDate('');
      setRescheduleTime('');
    }
  }, [selectedOrderForEtaExtension]);

  // Botón atrás de Android: doble toque para salir en el panel principal. En
  // el resto conserva el retroceso normal del historial.
  const backRootRef = useRef({ section: activeSection, ticket: false, eta: false });
  backRootRef.current = {
    section: activeSection,
    ticket: selectedOrderForTicket !== null,
    eta: selectedOrderForEtaExtension !== null,
  };
  useEffect(() => {
    const handle = setupAndroidBackButton({
      isRoot: () =>
        backRootRef.current.section === 'dashboard' &&
        !backRootRef.current.ticket &&
        !backRootRef.current.eta,
      onFirstBackPress: () => pushToast('info', 'Salir de WingsLab', 'Pulsa de nuevo para salir'),
    });
    return () => handle?.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [showClosePromptModal, setShowClosePromptModal] = useState(false);
  const [extendingHours, setExtendingHours] = useState(false);
  // Chat Real-Time State
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [loadingChat, setLoadingChat] = useState(false);
  const [sendingChatMessage, setSendingChatMessage] = useState(false);
  const [unreadMessagesMap, setUnreadMessagesMap] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem('sadel.restaurant.unread') || '{}'); } catch { return {}; }
  });

  useEffect(() => { localStorage.setItem('sadel.restaurant.unread', JSON.stringify(unreadMessagesMap)); }, [unreadMessagesMap]);

  const [activeTicketTab, setActiveTicketTab] = useState<'comanda' | 'chat'>('comanda');
  const selectedOrderForTicketIdRef = useRef(selectedOrderForTicket?.id || '');
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    selectedOrderForTicketIdRef.current = activeTicketTab === 'chat' ? selectedOrderForTicket?.id || '' : '';
    if (activeTicketTab === 'chat' && selectedOrderForTicket?.id) {
      // Clear unread count for this order
      setUnreadMessagesMap((prev) => {
        const next = { ...prev };
        delete next[selectedOrderForTicket.id];
        return next;
      });
    }
  }, [selectedOrderForTicket?.id, activeTicketTab]);

  useEffect(() => {
    if (activeTicketTab !== 'chat' || !selectedOrderForTicket) return;
    const timer = window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    return () => window.clearTimeout(timer);
  }, [chatMessages, activeTicketTab, selectedOrderForTicket]);


  const [emergencyDeliveryOrderId, setEmergencyDeliveryOrderId] = useState<string | null>(null);
  const [emergencyReason, setEmergencyReason] = useState('');
  const [emergencyConfirmed, setEmergencyConfirmed] = useState(false);
  const [unassignConfirmOrderId, setUnassignConfirmOrderId] = useState<string | null>(null);
  const [uncertainAssignments, setUncertainAssignments] = useState<Record<string, boolean>>({});
  useEffect(() => { setUncertainAssignments({}); }, [apiBase, token, profile?.id]);
  const [activeQrCodeData, setActiveQrCodeData] = useState<{ token: string; orderReference: string; id: string; url?: string } | null>(null);
  const [incomingOrderQueue, setIncomingOrderQueue] = useState<string[]>([]);
  const [kitchenClockNow, setKitchenClockNow] = useState(Date.now());
  const [acceptancePromptOrderId, setAcceptancePromptOrderId] = useState<string | null>(null);
  const [handoverPromptOrderId, setHandoverPromptOrderId] = useState<string | null>(null);
  const [handoverPinInput, setHandoverPinInput] = useState('');
  const [handoverError, setHandoverError] = useState<string | null>(null);
  const [handoverAttemptsLeft, setHandoverAttemptsLeft] = useState(3);
  const [pickupConfirmOrderId, setPickupConfirmOrderId] = useState<string | null>(null);
  const [pickupConfirmPinInput, setPickupConfirmPinInput] = useState('');
  const [pickupConfirmError, setPickupConfirmError] = useState<string | null>(null);
  const [pickupConfirmAttemptsLeft, setPickupConfirmAttemptsLeft] = useState(3);
  const [confirmIncomingRejectId, setConfirmIncomingRejectId] = useState<string | null>(null);
  const [selectedPreparationTime, setSelectedPreparationTime] = useState<PreparationPresetMinutes>(15);
  const [isSelectingPrepTime, setIsSelectingPrepTime] = useState(false);
  const [isScheduledMode, setIsScheduledMode] = useState(false);
  const [scheduledDeliveryDate, setScheduledDeliveryDate] = useState('');
  const [scheduledDeliveryTime, setScheduledDeliveryTime] = useState('');
  const [scheduledMeridiem, setScheduledMeridiem] = useState<'AM' | 'PM'>('PM');
  const [storeDraft, setStoreDraft] = useState<StoreProfileDraft>({
    name: '',
    description: '',
    seoTitle: '',
    seoDescription: '',
    address: '',
    houseNumber: '',
    latitude: '',
    longitude: '',
    contactPhone: '',
    email: '',
    logo: '',
    coverImage: '',
    hasOwnDelivery: false,
    supportsNetworkDelivery: true,
    pickupOnly: false,
    minDeliveryTime: '',
    maxDeliveryTime: '',
    deliveryFee: '',
    deliveryRadius: '',
    deliveryPricingModel: 'fixed',
    serviceFee: '0',
    deliveryBaseRate: '',
    deliveryPerKmRate: '',
    deliveryMinFee: '',
    deliveryMaxFee: '',
    maxCashOrder: '',
    acceptsCash: true,
    acceptsCard: false,
    storeCategories: [],
    enableTicketPrinting: true,
    instagram: '',
    facebook: '',
    tiktok: '',
    promoFreeDeliveryThreshold: '',
    promoMinOrderAmount: '',
    promoMinOrderPercent: '',
  });
  const [savingStoreProfile, setSavingStoreProfile] = useState(false);
  const [savingMenuLayout, setSavingMenuLayout] = useState<'cards' | 'list' | null>(null);
  const [showSaveSuccessModal, setShowSaveSuccessModal] = useState(false);
  const [operatingHoursDraft, setOperatingHoursDraft] = useState<OperatingHourItem[]>(
    buildDefaultOperatingHours()
  );
  const [savingOperatingHours, setSavingOperatingHours] = useState(false);
  const [currentPasswordDraft, setCurrentPasswordDraft] = useState('');
  const [newPasswordDraft, setNewPasswordDraft] = useState('');
  const [confirmPasswordDraft, setConfirmPasswordDraft] = useState('');
  const [updatingOperationalStatus, setUpdatingOperationalStatus] = useState(false);
  const [isStatusBlockedModalOpen, setIsStatusBlockedModalOpen] = useState(false);
  const [statusToast, setStatusToast] = useState<{
    type: 'open' | 'close' | 'pause' | 'resume';
    title: string;
    description: string;
  } | null>(null);
  const [showCloseConfirmModal, setShowCloseConfirmModal] = useState(false);

  useEffect(() => {
    if (statusToast) {
      const timer = setTimeout(() => setStatusToast(null), 3200);
      return () => clearTimeout(timer);
    }
  }, [statusToast]);

  const [savingPassword, setSavingPassword] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState('perfil');
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  useEffect(() => {
    if (activeSettingsTab !== 'ubicacion') {
      setAddressSuggestions([]);
    }
  }, [activeSettingsTab]);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryIcon, setNewCategoryIcon] = useState('');
  const [categoryIconSearch, setCategoryIconSearch] = useState('');

  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [savingProductChanges, setSavingProductChanges] = useState(false);
  const [processingProductImage, setProcessingProductImage] = useState(false);
  const [productImageValidationError, setProductImageValidationError] = useState('');
  const [activeAvailabilityProductId, setActiveAvailabilityProductId] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  useEffect(() => { const sync = () => setDarkMode(document.documentElement.classList.contains('dark')); sync(); const observer = new MutationObserver(sync); observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); return () => observer.disconnect(); }, []);
  const toggleDarkMode = () => { const value = document.documentElement.classList.contains('dark') ? 'light' : 'dark'; try { localStorage.setItem('wingslab.restaurant.theme', value); } catch {} window.dispatchEvent(new CustomEvent('wingslab:restaurant-theme', { detail: value })); };
  const [isPrintingTicket, setIsPrintingTicket] = useState(false);
  const printingTicketsRef = useRef(0);
  const printQueueRef = useRef(createPrintQueue());
  const printJobSequenceRef = useRef(0);
  const lastFailedPrintOrderRef = useRef<any>(null);
  const [printStatus, setPrintStatus] = useState<{
    id: number;
    tone: 'printing' | 'success' | 'error';
    title: string;
    message: string;
  } | null>(null);
  const [isDeleteProductModalOpen, setIsDeleteProductModalOpen] = useState(false);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);
  const [deletingProductName, setDeletingProductName] = useState('');
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [productDraft, setProductDraft] = useState<ProductDraft>({
    id: undefined,
    categoryId: '',
    name: '',
    description: '',
    price: '',
    sellBy: 'UNIT',
    unitPrice: '',
    minWeightG: '100',
    maxWeightG: '5000',
    stepWeightG: '250',
    weightPresets: [...DEFAULT_WEIGHT_PRESETS],
    image: '',
    images: [],
    imagePosition: '50% 50%',
    imageZoom: 100,
    isAdultOnly: false,
    trackStock: false,
    stock: '',
    lowStockThreshold: '5',
  });
  const [weightUnit, setWeightUnit] = useState<'kg' | 'g'>('kg');
  const [presetInput, setPresetInput] = useState('');
  const [presetInputError, setPresetInputError] = useState('');
  const [productConfigInherited, setProductConfigInherited] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importHasHeader, setImportHasHeader] = useState(false);
  const [importColumnMap, setImportColumnMap] = useState<Record<ImportFieldKey, number | undefined>>({
    name: 0,
    price: 1,
    category: 2,
    sellBy: 3,
    description: 4,
    discountPrice: 5,
    image: 6,
    modifiers: undefined,
  });
  const [importPromptCopied, setImportPromptCopied] = useState(false);
  const [importDefaultCategoryId, setImportDefaultCategoryId] = useState('');
  const [importCreateMissingCategories, setImportCreateMissingCategories] = useState(true);
  const [importingProducts, setImportingProducts] = useState(false);
  const [importResult, setImportResult] = useState<{
    created: number;
    skipped: number;
    errors: { index: number; name: string; message: string }[];
  } | null>(null);
  const [storeSearchQuery, setStoreSearchQuery] = useState('');
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [bulkCategoryTargetId, setBulkCategoryTargetId] = useState('');
  const [bulkActionLoading, setBulkActionLoading] = useState(false);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isCoverImageModalOpen, setIsCoverImageModalOpen] = useState(false);
  const [coverImageDraft, setCoverImageDraft] = useState('');
  const [coverImageValidationError, setCoverImageValidationError] = useState('');
  const [coverImagePreviewError, setCoverImagePreviewError] = useState(false);
  const [savingCoverImage, setSavingCoverImage] = useState(false);
  const [processingCoverImage, setProcessingCoverImage] = useState(false);
  const [isLogoModalOpen, setIsLogoModalOpen] = useState(false);
  const [logoDraft, setLogoDraft] = useState('');
  const [logoValidationError, setLogoValidationError] = useState('');
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const [savingLogo, setSavingLogo] = useState(false);
  const [processingLogo, setProcessingLogo] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [socketStatus, setSocketStatus] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle');
  const [socketAttempts, setSocketAttempts] = useState(0);

  const [isOrderAlertSoundEnabled, setIsOrderAlertSoundEnabled] = useState(true);
  const [orderAlertAudioState, setOrderAlertAudioState] = useState<'ready' | 'needs-gesture' | 'unsupported'>(
    'needs-gesture'
  );
  const [lastFailedAction, setLastFailedAction] = useState<RestaurantRetryAction | null>(null);
  const seenLiveEventKeysRef = useRef<Set<string>>(new Set());
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const pendingNotificationOrderIdRef = useRef<string | null>(null);
  const pendingEtaExtensionOrderIdRef = useRef<string | null>(null);
  // Ref a la función de suscripción push (se define más abajo); el SW la invoca
  // cuando el navegador rota/expira la suscripción (PUSH_SUBSCRIPTION_CHANGED).
  const subscribeToPushRef = useRef<((token: string) => Promise<unknown>) | null>(null);
  const clearSessionRef = useRef<(message?: string) => void>(clearSession);
  clearSessionRef.current = clearSession;

  // La ubicación en vivo solo se comparte desde la vista de reparto.
  const navigateToOrder = useCallback((orderId: string) => {
    if (!token || sessionUser?.role !== 'RESTAURANT') {
      return;
    }
    const currentOrders = ordersRef.current;
    const order = currentOrders?.find?.((o: any) => o.id === orderId);
    if (order) {
      setActiveSection('orders');
      setActiveTicketTab('comanda');
      setSelectedOrderForTicket(order);
      if (pendingEtaExtensionOrderIdRef.current === orderId) {
        setSelectedOrderForEtaExtension(order);
        pendingEtaExtensionOrderIdRef.current = null;
      }
    } else {
      pendingNotificationOrderIdRef.current = orderId;
      setActiveSection('orders');
    }
  }, [token, sessionUser]);
  const promptedIncomingOrderIdsRef = useRef<string[]>([]);
  const resolvedIncomingOrderIdsRef = useRef<string[]>([]);
  const autoRejectingOrderIdsRef = useRef<string[]>([]);
  const wakeLockRef = useRef<any>(null);
  const hasShownOrderAlertBlockedToastRef = useRef(false);
  const coverImageInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const productImageInputRef = useRef<HTMLInputElement | null>(null);
  const productImageExtraInputRef = useRef<HTMLInputElement | null>(null);
  const [imageEditor, setImageEditor] = useState<{ position: string; zoom: number } | null>(null);
  const cropDragRef = useRef<{ x: number; y: number; position: string } | null>(null);
  const lastProductConfigRef = useRef<{
    sellBy: ProductDraft['sellBy'];
    unitPrice: string;
    minWeightG: string;
    maxWeightG: string;
    stepWeightG: string;
    weightPresets: number[];
    imagePosition: string;
    imageZoom: number;
    isAdultOnly: boolean;
    optionGroups: ProductOptionGroup[];
  } | null>(null);
  const productNameInputRef = useRef<HTMLInputElement | null>(null);
  const productPriceInputRef = useRef<HTMLInputElement | null>(null);
  const productModalScrollRef = useRef<HTMLDivElement | null>(null);

  // Pull-to-refresh con listeners nativos en window (misma implementación que
  // la app del cliente): el gesto se captura con passive:false + preventDefault
  // para que el navegador no lo secuestre como scroll, y se excluyen contenedores
  // scrolleables internos (listas, modales, carruseles).
  const loadDashboardRef = useRef<() => Promise<void>>(async () => {});
  const handlePullToRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await loadDashboardRef.current();
    } finally {
      setIsRefreshing(false);
      setPullDistance(0);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('ontouchstart' in window)) return;

    let startY = -1;
    let startX = -1;
    let tracking = false;
    let reloading = false;
    let axis: 'pending' | 'vertical' | 'horizontal' = 'pending';
    let amount = 0;

    const atTop = () => {
      const docEl = document.documentElement;
      const scrollTop = window.pageYOffset || docEl.scrollTop || 0;
      return scrollTop <= 1;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (reloading) return;
      if (e.touches.length !== 1 || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (!atTop()) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, a, [role="button"], [data-no-pull], input, textarea, select, [contenteditable="true"], iframe, .gm-style')) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea, select, [contenteditable="true"]')) return;
      // No secuestrar el gesto dentro de listas, carruseles ni otros scrolls internos.
      for (let node = target; node && node !== document.body; node = node.parentElement) {
        const style = window.getComputedStyle(node);
        const hasOverflow = node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
        if (hasOverflow && /(auto|scroll|overlay)/.test(`${style.overflowY} ${style.overflowX}`)) return;
      }
      startY = e.touches[0]?.clientY ?? -1;
      startX = e.touches[0]?.clientX ?? -1;
      axis = 'pending';
      amount = 0;
      tracking = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || reloading) return;
      if (e.touches.length !== 1) {
        tracking = false;
        amount = 0;
        setPullDistance(0);
        return;
      }
      if (!atTop()) {
        tracking = false;
        amount = 0;
        setPullDistance(0);
        return;
      }
      const currentY = e.touches[0]?.clientY ?? -1;
      const currentX = e.touches[0]?.clientX ?? -1;
      if (startY < 0 || currentY < 0 || startX < 0 || currentX < 0) return;
      const distance = currentY - startY;
      const horizontalDistance = Math.abs(currentX - startX);
      if (axis === 'pending' && Math.max(Math.abs(distance), horizontalDistance) > 8) {
        axis = horizontalDistance > Math.abs(distance) ? 'horizontal' : 'vertical';
      }
      if (axis === 'horizontal') {
        tracking = false;
        amount = 0;
        setPullDistance(0);
        return;
      }
      if (distance <= 0) {
        amount = 0;
        setPullDistance(0);
        return;
      }
      e.preventDefault();
      amount = Math.min(distance * 0.5, 80);
      setPullDistance(amount);
    };

    const onTouchEnd = () => {
      if (!tracking || reloading) return;
      tracking = false;
      const shouldRefresh = axis === 'vertical' && amount >= 44;
      startY = -1;
      startX = -1;
      amount = 0;
      if (shouldRefresh) {
        reloading = true;
        void handlePullToRefresh().finally(() => { reloading = false; });
      } else {
        setPullDistance(0);
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    const onTouchCancel = () => { tracking = false; startY = -1; startX = -1; amount = 0; setPullDistance(0); };
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [handlePullToRefresh]);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const data = await legacyRequestJson<{
          success: boolean;
          data: {
            restaurantPromoModalEnabled?: boolean;
            restaurantPromoModalImage?: string;
          };
        }>({ apiBase, path: '/settings', ...(v2 ? {} : { token }) });
        if (data.success) {
          if (data.data.restaurantPromoModalEnabled && data.data.restaurantPromoModalImage && isWingslabImage(data.data.restaurantPromoModalImage)) {
            setPromoImageUrl(data.data.restaurantPromoModalImage);
            try {
              // Clean up legacy key
              if (localStorage.getItem('sadel_restaurant_promo_date')) {
                localStorage.removeItem('sadel_restaurant_promo_date');
              }
              const lastSeenTimestamp = localStorage.getItem('sadel_restaurant_promo_timestamp');
              const lastSeenImage = localStorage.getItem('sadel_restaurant_promo_image');
              const now = Date.now();
              const twentyFourHours = 24 * 60 * 60 * 1000;

              let shouldShow = false;
              if (!lastSeenTimestamp || lastSeenImage !== data.data.restaurantPromoModalImage) {
                shouldShow = true;
              } else {
                const parsedTimestamp = parseInt(lastSeenTimestamp, 10);
                if (isNaN(parsedTimestamp) || (now - parsedTimestamp) > twentyFourHours) {
                  shouldShow = true;
                }
              }

              if (shouldShow) {
                setShowPromoModal(true);
                localStorage.setItem('sadel_restaurant_promo_timestamp', now.toString());
                localStorage.setItem('sadel_restaurant_promo_image', data.data.restaurantPromoModalImage);
              }
            } catch (e) {
              console.warn("Storage restricted, showing modal without saving state", e);
              setShowPromoModal(true);
            }
          }
        }
      } catch (error) {
        console.error('Error fetching settings:', error);
      }
    };
    fetchSettings();
  }, [apiBase, token]);

  useEffect(() => {
    const savedSession = v2 ? null : readStoredSession(storageKey);
    if (savedSession?.user) {
      setSessionUser(savedSession.user);
      setToken(savedSession.token || '');
      if (savedSession.refreshToken) setRefreshToken(savedSession.refreshToken);
    }
    setCheckingAuth(false);

    if (typeof window !== 'undefined') {
      // El modo oscuro es por sesión: siempre se inicia claro y solo se
      // mantiene mientras el usuario no cierre/recargue la app. Estado del
      // switch sincronizado con la clase real en <html>.


      // La sección inicial siempre es el inicio. No se restaura la última
      // pestaña visitada: la navegación es estado de la URL/sesión, no una
      // preferencia persistente. Limpiamos la clave de versiones anteriores.
      try { window.localStorage.removeItem('restaurantActiveSection'); } catch { /* sin persistencia */ }

      // Cross-tab sound dedup: listen for alerts from other tabs
      try {
        const bc = new BroadcastChannel('sadel-order-alert');
        bc.onmessage = () => {
          (window as any).__sadelLastAlertFromOtherTab = Date.now();
        };
      } catch { /* BroadcastChannel not supported */ }

      const savedOrderAlertSoundPreference = window.localStorage.getItem(orderAlertSoundPreferenceKey);
      if (savedOrderAlertSoundPreference === 'false') {
        setIsOrderAlertSoundEnabled(false);
      }
    }

    if (savedSession?.apiBase && savedSession.apiBase.startsWith('/')) {
      setApiBase(savedSession.apiBase);
    }

    if (savedSession?.token) {
      setToken(savedSession.token);
    }

    if (savedSession?.user) {
      setSessionUser(savedSession.user);
    }
  }, []);

  useEffect(() => {
    if (!v2) return;
    setToken(v2.session.token);
    setSessionUser(v2.session.usuario as unknown as AuthUser);
  }, [v2?.session]);

  useEffect(() => {
    // Solo se restablece la suscripción cuando el permiso YA fue concedido en una
    // sesión anterior. El primer permiso (estado 'default') debe pedirse desde un
    // gesto del usuario (banner "Activar notificaciones"); pedirlo al cargar la
    // página es ignorado en silencio por iOS y Chrome.
    if (!token || typeof window === 'undefined') return;

    // El bridge de Capacitor puede inyectarse después del montaje. Sin esperar,
    // la app decide "soy web" dentro del APK, se suscribe por web-push y nunca
    // registra el token FCM: Android se queda sin notificaciones.
    let cancelled = false;
    void waitForNativeBridge({ isReady: () => isNativePlatform() }).then((bridgeReady) => {
      if (cancelled) return;

      if (bridgeReady) {
        // En la app nativa el permiso se consulta vía plugin (sin diálogo) y el
        // token FCM se re-sincroniza con el backend en cada arranque.
        checkNativePushPermission().then((granted) => {
          if (!cancelled && granted) void subscribeToPushRef.current?.(token);
        });
        return;
      }

      if ('Notification' in window && Notification.permission === 'granted') {
        void subscribeToPushRef.current?.(token);
      }
    });

    return () => { cancelled = true; };
  }, [token]);

  // Leer orderId de la URL (cuando se da click a una notificación push)
  useEffect(() => {
    if (!token) return;

    const checkUrlForOrderId = () => {
      const params = new URLSearchParams(window.location.search);
      const orderId = params.get('orderId');
      if (orderId) {
        window.history.replaceState({}, '', window.location.pathname);
        navigateToOrder(orderId);
      }
    };

    checkUrlForOrderId();
    window.addEventListener('focus', checkUrlForOrderId);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkUrlForOrderId();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', checkUrlForOrderId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [token, navigateToOrder]);

  // Recibir orderId via postMessage del Service Worker (más confiable que URL para clientes existentes)
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSWMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NOTIFICATION_CLICK') {
        const orderId = event.data.orderId;
        if (orderId && token && sessionUser && sessionUser.role === 'RESTAURANT') {
          if (event.data.action === 'extend-eta') {
            pendingEtaExtensionOrderIdRef.current = orderId;
          }
          navigateToOrder(orderId);
        }
      }
      // El navegador rotó/expiró la suscripción push: re-suscribir de inmediato
      // para que el restaurante no se quede sin avisos de pedidos. Sin esto la
      // notificación solo volvía tras reabrir la app manualmente.
      if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        const storedToken = v2 ? v2.ui.read()?.token : readStoredSession(storageKey).token;
        if (storedToken && subscribeToPushRef.current) {
          void subscribeToPushRef.current(storedToken);
        }
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSWMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSWMessage);
    };
  }, [navigateToOrder, token, sessionUser]);

  // En la app nativa, el toque de una notificación FCM llega por el plugin de
  // Capacitor (no hay service worker): navegar al pedido correspondiente.
  useEffect(() => {
    if (typeof window === 'undefined' || !isNativePlatform() || !token || !sessionUser || sessionUser.role !== 'RESTAURANT') return;

    const off = onNativeNotificationTap(({ orderId, action }) => {
      if (!orderId || !token || !sessionUser || sessionUser.role !== 'RESTAURANT') return;
      if (action === 'extend-eta') {
        pendingEtaExtensionOrderIdRef.current = orderId;
      }
      navigateToOrder(orderId);
    });
    return off;
  }, [token, sessionUser, navigateToOrder]);

  // Buscar en IndexedDB si postMessage se perdió (fallback para notificaciones)
  useEffect(() => {
    if (typeof window === 'undefined' || !token || !sessionUser || sessionUser.role !== 'RESTAURANT') return;

    const checkIndexedDB = async () => {
      try {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = window.indexedDB.open('sadel-push', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('pending', { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction('pending', 'readonly');
        const store = tx.objectStore('pending');
        const data = await new Promise<{ id: string; value: string; action?: string } | undefined>((resolve) => {
          const req = store.get('orderId');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
        });
        if (data?.value) {
          // Limpiar inmediatamente
          const cleanTx = db.transaction('pending', 'readwrite');
          cleanTx.objectStore('pending').delete('orderId');
          await new Promise(r => { cleanTx.oncomplete = r; });
          if (token && sessionUser && sessionUser.role === 'RESTAURANT') {
            if (data.action === 'extend-eta') {
              pendingEtaExtensionOrderIdRef.current = data.value;
            }
            navigateToOrder(data.value);
          }
        }
      } catch {}
    };

    checkIndexedDB();
  }, [token, sessionUser, navigateToOrder]);

  // Cuando se carguen órdenes y tengamos un orderId pendiente de notificación, seleccionarla
  useEffect(() => {
    const pendingId = pendingNotificationOrderIdRef.current;
    if (!pendingId || orders.length === 0) return;
    const order = orders.find((o) => o.id === pendingId);
    if (order) {
      setActiveTicketTab('comanda');
      setSelectedOrderForTicket(order);
      if (pendingEtaExtensionOrderIdRef.current === pendingId) {
        setSelectedOrderForEtaExtension(order);
        pendingEtaExtensionOrderIdRef.current = null;
      }
      pendingNotificationOrderIdRef.current = null;
    }
  }, [orders]);

  useEffect(() => {
    if (activeSection !== 'settings' || activeSettingsTab !== 'ubicacion') {
      return;
    }

    let cancelled = false;

    const initSettingsMap = (google: any) => {
      const lat = parseFloat(storeDraft.latitude) || 19.4326;
      const lng = parseFloat(storeDraft.longitude) || -99.1332;

      const mapElement = document.getElementById('settings-map');
      if (!mapElement) return;

      const isMapStillConnected = settingsMapRef.current && document.body.contains(settingsMapRef.current.getDiv());

      if (!isMapStillConnected) {
        const map = new google.maps.Map(mapElement, {
          center: { lat, lng },
          zoom: 16,
          mapTypeControl: false,
          streetViewControl: false,
        });
        settingsMapRef.current = map;

        const marker = new google.maps.Marker({
          position: { lat, lng },
          map: map,
          draggable: true,
        });
        settingsMarkerRef.current = marker;

        marker.addListener('dragend', async () => {
          const position = marker.getPosition();
          if (!position) return;
          const location = { lat: position.lat(), lng: position.lng() };

          setStoreDraft((current) => ({
            ...current,
            latitude: String(location.lat),
            longitude: String(location.lng),
          }));

          // Debounce repeated marker adjustments; only the final position is geocoded.
          if (settingsGeocodeTimerRef.current) clearTimeout(settingsGeocodeTimerRef.current);
          const requestSeq = ++settingsGeocodeSeqRef.current;
          settingsGeocodeTimerRef.current = setTimeout(() => {
            settingsGeocodeTimerRef.current = null;

            try {
              const geocoder = new google.maps.Geocoder();
              geocoder.geocode({ location }, (results: any, status: any) => {
              if (requestSeq !== settingsGeocodeSeqRef.current) return;
              if (status === "OK" && results && results[0]) {
                const address = results[0].formatted_address;
                let houseNumber = '';
                const houseComponent = results[0].address_components.find((c: any) => c.types.includes('street_number'));
                if (houseComponent) houseNumber = houseComponent.long_name;

                setStoreDraft((current) => ({
                  ...current,
                  address: address,
                  houseNumber: houseNumber,
                }));
              }
            });
            } catch (err) {
              if (requestSeq === settingsGeocodeSeqRef.current) console.error('Error in reverse geocoding:', err);
            }
          }, 500);
        });
      } else {
        const pos = { lat, lng };
        google.maps.event.trigger(settingsMapRef.current, 'resize');
        settingsMapRef.current.setCenter(pos);
        settingsMarkerRef.current.setPosition(pos);
      }
    };

    void ensureGoogleMapsScript().then((google) => {
      if (cancelled || !google) return;
      initSettingsMap(google);
    });

    return () => {
      cancelled = true;
    };
  }, [activeSection, activeSettingsTab, storeDraft.latitude, storeDraft.longitude]);

  const profileAddress = profile?.address;
  useEffect(() => {
    if (!storeDraft.address || storeDraft.address.length < 5) {
      addressSearchSourceRef.current?.cancel();
      setAddressSuggestions([]);
      return;
    }

    if (profileAddress && storeDraft.address && profileAddress.startsWith(storeDraft.address)) {
      addressSearchSourceRef.current?.cancel();
      setAddressSuggestions([]);
      return;
    }

    if (ignoreAddressSearchRef.current) {
      ignoreAddressSearchRef.current = false;
      return;
    }

    if (!addressSearchSourceRef.current) {
      addressSearchSourceRef.current = createPlacesSource({ minLength: 5 });
    }

    addressSearchSourceRef.current.search(storeDraft.address, {
      onResults: (suggestions) => setAddressSuggestions(suggestions.map((s) => ({
        display_name: s.name,
        place_id: s.place_id,
        placePrediction: s.placePrediction,
      }))),
      onBusy: setIsSearchingAddress,
    });

    return () => addressSearchSourceRef.current?.cancel();
  }, [storeDraft.address, profileAddress]);

  function persistSession(nextToken: string, user: AuthUser, nextRefreshToken?: string) {
    setToken(nextToken);
    setSessionUser(user);
    if (nextRefreshToken) setRefreshToken(nextRefreshToken);
    persistStoredSession({
      storageKey,
      apiBase,
      token: nextToken,
      refreshToken: nextRefreshToken,
      user,
      replaceRefreshToken: true,
    });
  }

  function buildRefreshConfig() {
    const expectedUserId = sessionUser?.id;
    return {
      storageKey,
      refreshToken,
      isCurrent: (accessToken: string, expectedRefreshToken: string | null | undefined) => {
        const stored = readStoredSession(storageKey);
        return Boolean(expectedUserId && stored.user?.id === expectedUserId &&
          stored.token === accessToken && stored.refreshToken === (expectedRefreshToken || null));
      },
      onRefreshed: (accessToken: string, newRefreshToken: string) => {
        const stored = readStoredSession(storageKey);
        if (stored.user?.id !== expectedUserId || stored.token !== accessToken ||
            stored.refreshToken !== newRefreshToken) return;
        setToken(accessToken);
        setRefreshToken(newRefreshToken);
      },
      onRefreshFailed: () => {
        clearSession('Tu sesión expiró. Vuelve a iniciar sesión.');
      },
    } as const;
  }

  // Las secciones que usan el cliente compartido (por ejemplo, pagos en
  // revisión) deben recuperar la sesión con el mismo coordinador que el panel.
  // Sin este default recibían 401 directamente al caducar el access token.
  useEffect(() => {
    if (v2 || !token || sessionUser?.role !== 'RESTAURANT') {
      setDefaultRefreshConfig(null);
      return;
    }
    setDefaultRefreshConfig(buildRefreshConfig());
    return () => setDefaultRefreshConfig(null);
  }, [Boolean(v2), token, refreshToken, sessionUser?.id, sessionUser?.role]);

  function apiRequest<T>(params: {
    apiBase: string;
    path: string;
    token?: string;
    options?: RequestInit;
    fallbackMessage?: string;
    timeoutMs?: number;
    retry?: { attempts?: number; backoffMs?: number };
  }): Promise<T> {
    return requestJson<T>({
      ...params,
      refreshConfig: buildRefreshConfig(),
    });
  }
  const apiRequestRef = useRef(apiRequest);
  apiRequestRef.current = apiRequest;

  const fetchOrders = useCallback((): Promise<OrdersResponse> => {
    if (ordersRequestFlightRef.current) return ordersRequestFlightRef.current;
    let sharedRequest: Promise<OrdersResponse>;
    // El controlador debe ser nuevo en cada intento y cubrir también la lectura
    // del cuerpo. Solo se reintenta este GET, nunca acciones sobre pedidos.
    const attempt = async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      try {
        return await apiRequestRef.current<OrdersResponse>({
          apiBase,
          path: '/restaurant-panel/pedidos',
          token,
          options: { signal: controller.signal },
          fallbackMessage: 'No se pudieron cargar los pedidos.',
          timeoutMs: 8000,
          retry: { attempts: 0 },
        });
      } finally { clearTimeout(timeout); }
    };
    sharedRequest = attempt().catch(async reason => {
      if (!isTransientRequestError(reason)) throw reason;
      await new Promise(resolve => setTimeout(resolve, 500));
      return attempt();
    }).finally(() => {
      if (ordersRequestFlightRef.current === sharedRequest) ordersRequestFlightRef.current = null;
    });
    ordersRequestFlightRef.current = sharedRequest;
    return sharedRequest;
  }, [apiBase, token]);

  const subscribeToPush = async (tokenToUse: string): Promise<
    | { ok: true }
    | { ok: false; reason: 'DENIED' | 'BLOCKED' | 'V2_DISABLED' | 'INSECURE' | 'NOT_SUPPORTED' | 'VAPID_NOT_CONFIGURED' | 'SUBSCRIBE_FAILED' | 'UNKNOWN' }
  > => {
    if (typeof window === 'undefined') {
      return { ok: false, reason: 'NOT_SUPPORTED' };
    }
    const generation = v2?.session.generation;
    const isSessionCurrent = generation && v2 ? () => v2.ui.isCurrent(generation) : undefined;
    if (isSessionCurrent && !isSessionCurrent()) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
    const v2PushRequest = v2 && isSessionCurrent ? async (path: string, init: RequestInit) => {
      if (!isSessionCurrent()) throw new Error('La sesión cambió antes del registro push');
      const response = await v2.ui.request(path, init);
      if (!isSessionCurrent()) throw new Error('La sesión cambió durante el registro push');
      return response;
    } : undefined;

    // App nativa (WebView Capacitor): no hay serviceWorker ni Notification web,
    // se usa FCM con el permiso y el token del plugin.
    if (isNativePlatform()) {
      // El transporte transaccional V2 implementado aquí es Web Push. FCM
      // conserva su gate hasta que tenga el mismo protocolo versionado.
      if (v2) return { ok: false, reason: 'V2_DISABLED' };
      // La activación local actual es exclusivamente Web Push; FCM de la APK
      // continúa bloqueado de forma deliberada.
      if (!wingslabExternalServicesEnabled()) return { ok: false, reason: 'BLOCKED' };
      const permission = await requestNativePushPermission();
      if (permission !== 'granted') {
        return { ok: false, reason: permission === 'unavailable' ? 'NOT_SUPPORTED' : 'DENIED' };
      }
      const result = await registerNativePush(apiBase, tokenToUse, isSessionCurrent, v2PushRequest);
      if (!result.ok) {
        console.error('[Push] FCM registration failed:', result.reason);
        return { ok: false, reason: 'SUBSCRIBE_FAILED' };
      }
      return { ok: true };
    }

    if (!('serviceWorker' in navigator) || !('Notification' in window)) {
      return { ok: false, reason: 'NOT_SUPPORTED' };
    }

    // Push/Notification requieren un contexto seguro (HTTPS). Sin ello el navegador
    // ignora la petición en silencio: es la causa #1 de "no llegan notificaciones".
    if (window.isSecureContext === false) {
      return { ok: false, reason: 'INSECURE' };
    }

    // Request notification permission first
    if (Notification.permission === 'default') {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          return { ok: false, reason: 'DENIED' };
        }
      } catch {
        return { ok: false, reason: 'DENIED' };
      }
    }
    if (Notification.permission !== 'granted') {
      return { ok: false, reason: 'BLOCKED' };
    }

    const fetchWithRetry = async (url: string, retries = 3): Promise<Response> => {
      const delays = [1000, 2000, 4000];
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await fetch(url);
          if (res.ok || res.status === 503) return res;
          if (attempt < retries) {
            await new Promise(r => setTimeout(r, delays[attempt]));
          }
        } catch {
          if (attempt < retries) {
            await new Promise(r => setTimeout(r, delays[attempt]));
          }
        }
      }
      throw new Error('VAPID endpoint did not return a successful response after retries');
    };

    try {
      // `ready` puede quedar pendiente indefinidamente si el SW no se registró;
      // con límite de tiempo el botón no se queda en "Activando..." para siempre.
      const registration = await new Promise<ServiceWorkerRegistration>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Service worker no disponible')), 15000);
        navigator.serviceWorker.ready.then(
          (reg) => { clearTimeout(timer); resolve(reg); },
          (error) => { clearTimeout(timer); reject(error); },
        );
      });
      const registerSubscription = async (subscription: PushSubscription) => {
        const subJson: any = subscription.toJSON();
        if (v2 && v2PushRequest && isSessionCurrent) {
          const bindingId = await registerRestaurantWebPushV2({
            token: tokenToUse,
            endpoint: subscription.endpoint,
            p256dh: subJson?.keys?.p256dh || '',
            auth: subJson?.keys?.auth || '',
            request: (path, init) => v2PushRequest(path, init ?? {}),
            isSessionCurrent,
          });
          return { ok: true, bindingId };
        }
        const response = await fetch(`${apiBase}/notifications/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenToUse}` },
          body: JSON.stringify(subscription),
        });
        if (!response.ok) return { ok: false, bindingId: null };
        const body = await response.json();
        return { ok: true, bindingId: body.bindingId };
      };

      const response = await fetchWithRetry(`${apiBase}/notifications/vapid-key`);
      let data: { publicKey?: string | null; configured?: boolean; error?: { code?: string } };
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      const publicKey = data.publicKey;
      if (response.status === 503 || !publicKey || data.configured === false) {
        return { ok: false, reason: 'VAPID_NOT_CONFIGURED' };
      }

      const existingSub = await registration.pushManager.getSubscription();
      if (existingSub) {
        // Reutilizamos la suscripción existente: recrearla en cada carga mata la
        // push en iOS y acumula endpoints huérfanos. Si el servidor la rechaza
        // (sub rota por VAPID distinto), la limpiamos y volvemos a suscribir.
        const subJson: any = existingSub.toJSON();
        const existingKey = subJson && typeof subJson === 'object' ? subJson.keys?.p256dh : undefined;
        if (!existingKey) {
          if (isSessionCurrent && !isSessionCurrent()) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
          try {
            await existingSub.unsubscribe();
          } catch { /* noop */ }
        } else {
          const result = await registerSubscription(existingSub);
          if (result.ok) {
            if (!await finishPushRegistration({ apiBase, prefix: 'sadel.restaurant', kind: 'web', identifier: existingSub.endpoint, authToken: tokenToUse, bindingId: result.bindingId, isSessionCurrent })) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
            if (isSessionCurrent && !isSessionCurrent()) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
            saveStoredPushEndpoint('sadel.restaurant', existingSub.endpoint);
            debugLog('Push subscription already active, re-synced to server');
            return { ok: true };
          }
          if (v2) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
          // La sub quedó huérfana/inservible: descartarla y re-suscribir abajo.
          if (isSessionCurrent && !isSessionCurrent()) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
          try {
            await existingSub.unsubscribe();
          } catch { /* noop */ }
        }
      }

      // Crear la suscripción con reintentos que manejan errores transitorios de
      // iOS (AbortError) y subs huérfanas por cambio de VAPID (InvalidStateError).
      let subscription: PushSubscription | null = null;
      const attempts = [0, 1, 2];
      for (const attempt of attempts) {
        try {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey)
          });
          break;
        } catch (subscribeError: any) {
          if (subscribeError?.name === 'InvalidStateError') {
            // La VAPID cambió: limpiar la sub vieja y reintentar una vez.
            const stale = await registration.pushManager.getSubscription();
            if (stale) {
              if (isSessionCurrent && !isSessionCurrent()) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
              try { await stale.unsubscribe(); } catch { /* noop */ }
            }
            continue;
          }
          if (subscribeError?.name === 'AbortError' && attempt < attempts.length - 1) {
            await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
            continue;
          }
          console.error('[Push] Error al suscribir:', subscribeError);
          return { ok: false, reason: 'SUBSCRIBE_FAILED' };
        }
      }
      if (!subscription) {
        return { ok: false, reason: 'SUBSCRIBE_FAILED' };
      }

      const result = await registerSubscription(subscription);
      if (!result.ok) {
        console.error('Push subscription rejected by server');
        return { ok: false, reason: 'SUBSCRIBE_FAILED' };
      }

      if (!await finishPushRegistration({ apiBase, prefix: 'sadel.restaurant', kind: 'web', identifier: subscription.endpoint, authToken: tokenToUse, bindingId: result.bindingId, isSessionCurrent })) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
      if (isSessionCurrent && !isSessionCurrent()) return { ok: false, reason: 'SUBSCRIBE_FAILED' };
      saveStoredPushEndpoint('sadel.restaurant', subscription.endpoint);
      debugLog('Subscribed to push notifications');
      return { ok: true };
    } catch (error) {
      console.error('Failed to subscribe to push:', error);
      return { ok: false, reason: 'SUBSCRIBE_FAILED' };
    }
  };

  // Exponer subscribeToPush al listener del Service Worker (rotación de subs).
  subscribeToPushRef.current = subscribeToPush;

  useEffect(() => {
    void flushPendingDeviceUnpair(apiBase);
    const handleOnline = () => {
      void flushPendingDeviceUnpair(apiBase);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [apiBase]);

  useEffect(() => {
    const reconcile = () => {
      const current = v2 ? v2.ui.read()?.token : readStoredSession(storageKey).token;
      if (current) void subscribeToPushRef.current?.(current);
    };
    window.addEventListener('sadel:push-reconcile', reconcile);
    return () => window.removeEventListener('sadel:push-reconcile', reconcile);
  }, []);

  // Re-sincroniza la suscripción al volver a primer plano (p. ej. tras una
  // actualización del backend que exige ligar el dispositivo a la sesión).
  useEffect(() => {
    if (!token) return;
    let lastSync = 0;
    const resync = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastSync < 60_000) return;
      lastSync = now;
      const current = v2 ? v2.ui.read()?.token : readStoredSession(storageKey).token;
      if (current && 'Notification' in window && Notification.permission === 'granted') {
        void subscribeToPushRef.current?.(current);
      }
    };
    document.addEventListener('visibilitychange', resync);
    window.addEventListener('online', resync);
    return () => {
      document.removeEventListener('visibilitychange', resync);
      window.removeEventListener('online', resync);
    };
  }, [token, v2]);

  async function revokeRestaurantPush(jwt?: string | null) {
    const fcmToken = readNativeFcmToken();
    const endpoint = readStoredPushEndpoint('sadel.restaurant');
    const fcmBindingId = readPushBinding('sadel.restaurant', 'fcm', fcmToken);
    const endpointBindingId = readPushBinding('sadel.restaurant', 'web', endpoint);
    clearNativeFcmToken();
    clearStoredPushEndpoint('sadel.restaurant');
    await Promise.allSettled([
      revokeDevicePush({ apiBase, jwt, fcmToken, endpoint, fcmBindingId, endpointBindingId, timeoutMs: 3500 }),
      unsubscribeBrowserPush(),
    ]);
  }

  async function remoteLogout(message: string) {
    try {
      if (v2) {
        const currentToken = v2.ui.read()?.token || token || null;
        if (await v2.ui.logout(v2.session.generation)) {
          setShowLogoutWarningModal(false);
          await revokeRestaurantPush(currentToken);
        }
        return;
      }
      if (await logoutStoredSession(apiBase, storageKey, token) !== 'closed' || readStoredSession(storageKey).token) return;
      setShowLogoutWarningModal(false);
      clearSession(message);
    } catch {
      const message = 'No se pudo confirmar el cierre de sesión. Revisa tu conexión e inténtalo de nuevo; tu sesión sigue activa.';
      setLogoutCloseError(message);
      window.alert(message);
    }
  }

  useEffect(() => {
    if (v2) return;
    const syncSession = (event: StorageEvent) => {
      if (event.key !== `${storageKey}.token`) return;
      const current = readStoredSession(storageKey);
      if (!current.token) clearSessionRef.current('Tu sesión se cerró en otra pestaña.');
      else if (current.user) {
        setToken(current.token);
        setRefreshToken(current.refreshToken || '');
        setSessionUser(current.user);
      }
    };
    window.addEventListener('storage', syncSession);
    return () => window.removeEventListener('storage', syncSession);
  }, []);

  useEffect(() => {
    if (v2) return;
    const syncRefreshed = (event: Event) => {
      const current = readStoredSession(storageKey);
      if (current.token !== (event as CustomEvent<string>).detail || !current.user ||
          current.user.id !== sessionUser?.id) return;
      setToken(current.token);
      setRefreshToken(current.refreshToken || '');
    };
    window.addEventListener('sadel:token-refreshed', syncRefreshed);
    return () => window.removeEventListener('sadel:token-refreshed', syncRefreshed);
  }, [sessionUser?.id]);

  function clearSession(message?: string) {
    // El cierre v2 pertenece a la fachada y nunca debe borrar ni revocar v1.
    if (v2) return;
    // 1. Silenciar y detener de inmediato toda alarma nativa y de audio web
    try {
      stopNativeOrderAlarm();
    } catch {}
    try {
      stopWebRepeatAlarm();
    } catch {}
    try {
      stopAll();
    } catch {}

    // 2. Cancelar notificaciones activas de esta app en la bandeja del sistema
    try {
      cancelDeliveredNativeNotifications();
      closeActiveWebNotifications();
    } catch {}

    // 3. Desconectar websocket de manera sincrónica y abandonar canales
    if (socketRef.current) {
      try {
        socketRef.current.removeAllListeners();
        socketRef.current.emit('leave-room', sessionUser?.id, 'RESTAURANT');
        socketRef.current.disconnect();
      } catch {}
      socketRef.current = null;
    }

    // 4. Revocar registros push del dispositivo y desuscribir el navegador
    const currentToken = token || readStoredSession(storageKey).token;
    void revokeRestaurantPush(currentToken).catch(() => {});

    // 5. Limpiar estados y referencias locales
    promptedIncomingOrderIdsRef.current = [];
    resolvedIncomingOrderIdsRef.current = [];
    autoRejectingOrderIdsRef.current = [];
    pendingNotificationOrderIdRef.current = null;
    pendingEtaExtensionOrderIdRef.current = null;

    setToken('');
    setRefreshToken('');
    setSessionUser(null);
    setPassword('');
    setIsMobileNavOpen(false);
    setActiveSection('dashboard');
    setProfile(null);
    setProfileLoadState('idle');
    setOrders([]);
    ordersSyncGateRef.current.invalidate();
    uncertainOrderIdsRef.current.clear();
    setOrderSyncError('');
    setProducts([]);
    setCategories([]);
    setSocketStatus('idle');
    setSocketAttempts(0);
    setLastFailedAction(null);
    lastFailedPrintOrderRef.current = null;
    setPrintStatus(null);
    setSelectedOrderForTicket(null);
    setSelectedOrderForEtaExtension(null);
    setIncomingOrderQueue([]);
    setAcceptancePromptOrderId(null);
    setHandoverPromptOrderId(null);
    setSelectedPreparationTime(15);
    setStoreDraft({
      name: '',
      description: '',
      seoTitle: '',
      seoDescription: '',
      address: '',
      houseNumber: '',
      latitude: '',
      longitude: '',
      contactPhone: '',
      email: '',
      logo: '',
      coverImage: '',
      hasOwnDelivery: false,
      supportsNetworkDelivery: true,
      pickupOnly: false,
      minDeliveryTime: '',
      maxDeliveryTime: '',
      deliveryFee: '',
      deliveryRadius: '',
      deliveryPricingModel: 'fixed',
      serviceFee: '0',
      deliveryBaseRate: '',
      deliveryPerKmRate: '',
      deliveryMinFee: '',
      deliveryMaxFee: '',
      maxCashOrder: '',
      acceptsCash: true,
      acceptsCard: false,
      storeCategories: [],
      enableTicketPrinting: true,
      instagram: '',
      facebook: '',
      tiktok: '',
      promoFreeDeliveryThreshold: '',
      promoMinOrderAmount: '',
      promoMinOrderPercent: '',
    });
    setIsCategoryModalOpen(false);
    setNewCategoryName('');

    setIsProductModalOpen(false);
    setSavingProductChanges(false);
    setProcessingProductImage(false);
    setProductImageValidationError('');
    setActiveAvailabilityProductId(null);
    setIsDeleteProductModalOpen(false);
    setDeletingProductId(null);
    setDeletingProductName('');
    setIsCoverImageModalOpen(false);
    setCoverImageDraft('');
    setCoverImageValidationError('');
    setCoverImagePreviewError(false);
    setIsLogoModalOpen(false);
    setLogoDraft('');
    setLogoValidationError('');
    setLogoPreviewError(false);
    setProductDraft(buildEmptyProductDraft(categories[0]?.id || ''));
    clearStoredSession(storageKey);
    if (message) {
      setAuthMessage(message);
    }
  }

  useEffect(() => {
    if (
      !selectedOrderForTicket &&
      incomingOrderQueue.length === 0 &&
      !acceptancePromptOrderId &&
      !handoverPromptOrderId &&
      !isCoverImageModalOpen &&
      !isLogoModalOpen &&
      !isCategoryModalOpen &&
      !isProductModalOpen
    ) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [
    acceptancePromptOrderId,
    handoverPromptOrderId,
    isCoverImageModalOpen,
    isLogoModalOpen,
    incomingOrderQueue.length,
    isCategoryModalOpen,
    isProductModalOpen,
    selectedOrderForTicket,
  ]);

  useEffect(() => {
    if (!selectedOrderForTicket) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || incomingOrderQueue.length > 0) return;
      if (activeTicketTab === 'chat') setActiveTicketTab('comanda');
      else setSelectedOrderForTicket(null);
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [incomingOrderQueue.length, selectedOrderForTicket, activeTicketTab]);

  const pendingIncomingOrders = useMemo(
    () => [...orders]
      .filter((order) => order.status === 'PENDING')
      .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime() || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    [orders],
  );
  const pendingIncomingOrderMap = useMemo(
    () => new Map(pendingIncomingOrders.map((order) => [order.id, order])),
    [pendingIncomingOrders],
  );
  const queuedPendingOrderIds = incomingOrderQueue.filter((orderId) => pendingIncomingOrderMap.has(orderId));
  const queuedPendingOrders = queuedPendingOrderIds
    .map((orderId) => pendingIncomingOrderMap.get(orderId))
    .filter((order): order is OrderItem => Boolean(order));
  const activeIncomingOrder = incomingOrderQueue[0] ? pendingIncomingOrderMap.get(incomingOrderQueue[0]) || null : null;
  useEffect(() => {
    setConfirmIncomingRejectId(null);
  }, [activeIncomingOrder?.id]);
  const incomingId = activeIncomingOrder?.id;
  const [reviewClock, setReviewClock] = useState<{ id: string; startedAt: string } | null>(null);
  useEffect(() => {
    if (!incomingId || !token) return;
    let active = true;
    let pending = false;
    let synchronized = false;
    const start = async () => {
      if (pending || synchronized || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const result = await requestJson<{ success: true; data: { expiresAt: number | null; serverNow: number } }>({ apiBase, token, options: { method: 'POST' }, path: `/restaurant-panel/pedidos/${incomingId}/iniciar-revision` });
        if (!active) return;
        synchronized = true;
        const { expiresAt, serverNow } = result.data;
        if (expiresAt !== null) setReviewClock({ id: incomingId, startedAt: new Date(Date.now() + expiresAt - serverNow - 300_000).toISOString() });
      } catch { /* Retry while this order remains visible. */ }
      finally { pending = false; }
    };
    void start();
    const retry = window.setInterval(start, 5000);
    document.addEventListener('visibilitychange', start);
    return () => { active = false; window.clearInterval(retry); document.removeEventListener('visibilitychange', start); };
  }, [apiBase, token, incomingId]);
  const waitingIncomingOrders = queuedPendingOrders.filter(order => order.id !== activeIncomingOrder?.id);
  const acceptancePromptOrder =
    (acceptancePromptOrderId ? orders.find((order) => order.id === acceptancePromptOrderId) : null) || null;
  const acceptancePromptIsCustomerScheduled = Boolean(
    acceptancePromptOrder?.scheduledDeliveryAt && !acceptancePromptOrder.scheduledDeliveryCustomerAcceptedAt,
  );
  const handoverPromptOrder =
    (handoverPromptOrderId ? orders.find((order) => order.id === handoverPromptOrderId) : null) || null;
  const pickupConfirmOrder =
    (pickupConfirmOrderId ? orders.find((order) => order.id === pickupConfirmOrderId) : null) || null;
  const pickupConfirmSaving = pickupConfirmOrder ? activeActionKey === `${pickupConfirmOrder.id}:marcarRecogido` : false;
  const pickupConfirmIsCash = pickupConfirmOrder?.paymentMethod === 'CASH';
  const pickupConfirmOrderLabel = pickupConfirmOrder
    ? pickupConfirmOrder.dailyCounter
      ? `Pedido #${String(pickupConfirmOrder.dailyCounter).padStart(3, '0')}`
      : pickupConfirmOrder.orderReference || 'Pedido'
    : '';
  const pickupConfirmCustomerName = pickupConfirmOrder
    ? [pickupConfirmOrder.customer?.user?.name, pickupConfirmOrder.customer?.user?.lastName].filter(Boolean).join(' ').trim()
    : '';
  const closePickupConfirm = useCallback(() => {
    setPickupConfirmOrderId(null);
    setPickupConfirmPinInput('');
    setPickupConfirmError(null);
    setPickupConfirmAttemptsLeft(3);
  }, [setPickupConfirmOrderId, setPickupConfirmPinInput, setPickupConfirmError, setPickupConfirmAttemptsLeft]);

  useEffect(() => {
    if (!pickupConfirmOrder) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pickupConfirmSaving) closePickupConfirm();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [pickupConfirmOrder, pickupConfirmSaving, closePickupConfirm]);

  useEffect(() => {
    if (handoverPromptOrder?.handoverPinAttempts != null) {
      setHandoverAttemptsLeft(Math.max(0, 3 - (handoverPromptOrder.handoverPinAttempts as number)));
    } else if (handoverPromptOrder) {
      setHandoverAttemptsLeft(3);
    }
  }, [handoverPromptOrder]);

  useEffect(() => {
    if (pickupConfirmOrder?.handoverPinAttempts != null) {
      setPickupConfirmAttemptsLeft(Math.max(0, 3 - (pickupConfirmOrder.handoverPinAttempts as number)));
    } else if (pickupConfirmOrder) {
      setPickupConfirmAttemptsLeft(3);
    }
  }, [pickupConfirmOrder]);

  // Los avisos flotantes del panel están desactivados.
  function pushToast(_tone: ToastItem['tone'], _title: string, _message: string) {}

  const warmOrderAlertAudio = useCallback(async () => {
    const ok = await warmup();
    setOrderAlertAudioState(getAudioState());
    return ok;
  }, []);

  const playIncomingOrderAlert = useCallback(async (force = false, isCurrent: () => boolean = () => true) => {
    if (!isOrderAlertSoundEnabled) return false;

    // En la APK el sonido lo pone el Foreground Service (funciona en segundo
    // plano y se corta al aceptar). La consulta al nativo confirma si está
    // sonando de verdad: solo entonces se calla la web. Si la alarma nativa no
    // está disponible ni ha iniciado, la web suena como alternativa para que
    // el pedido no pase inadvertido. `force` lo omite para el botón "Probar
    // sonido" de ajustes, que debe sonar aunque la alarma nativa esté activa.
    if (!force && (await nativeAlarmHandlesSound())) return false;
    if (!isCurrent()) return false;

    // Cross-tab dedup: skip if another tab just played (within 1s)
    if (!force && typeof window !== 'undefined' && (window as any).__sadelLastAlertFromOtherTab) {
      const elapsed = Date.now() - (window as any).__sadelLastAlertFromOtherTab;
      if (elapsed < 1000) return false;
    }

    const result = play('notifica');
    setOrderAlertAudioState(getAudioState());
    if (!force && result === 'played') try {
      const bc = new BroadcastChannel('sadel-order-alert');
      bc.postMessage('played');
      bc.close();
    } catch { /* BroadcastChannel not supported */ }

    return result === 'played';
  }, [isOrderAlertSoundEnabled]);

  const playDriverArrivedAlert = useCallback(async () => {
    if (!isOrderAlertSoundEnabled) return false;
    const result = play('llegue');
    setOrderAlertAudioState(getAudioState());
    return result === 'played';
  }, [isOrderAlertSoundEnabled]);


  // Ticker global (1s) para el countdown de "esperando respuesta de la red" en
  // las tarjetas de pedido. Independiente del loop de sonido para que el countdown
  // avance incluso sin solicitudes de apoyo en cola.
  const supportWaitTickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    const tick = () => setSupportCountdownNow(Date.now());
    tick();
    supportWaitTickRef.current = setInterval(tick, 1000);
    return () => {
      if (supportWaitTickRef.current) {
        clearInterval(supportWaitTickRef.current);
        supportWaitTickRef.current = null;
      }
    };
  }, []);


  const playOverdueAlert = useCallback(async () => {
    if (!isOrderAlertSoundEnabled) return false;
    const result = play('rezagado');
    setOrderAlertAudioState(getAudioState());
    return result === 'played';
  }, [isOrderAlertSoundEnabled]);

  const playChatPopSound = useCallback(async () => {
    if (!isOrderAlertSoundEnabled) return;
    // Con la app en segundo plano la notificación del sistema ya suena por el
    // canal "Mensaje de chat"; si la web también sonara se oiría doble.
    if (isNativeAppInBackground()) return;
    play('mensaje');
  }, [isOrderAlertSoundEnabled]);

  const handleOrderAlertSoundToggle = useCallback(
    (checked: boolean) => {
      setIsOrderAlertSoundEnabled(checked);

      if (typeof window !== 'undefined') {
        window.localStorage.setItem(orderAlertSoundPreferenceKey, checked ? 'true' : 'false');
      }

      if (checked) {
        hasShownOrderAlertBlockedToastRef.current = false;
        void warmOrderAlertAudio();
      }
    },
    [warmOrderAlertAudio]
  );






  function openAcceptOrderPrompt(orderId: string) {
    setSelectedPreparationTime(15);
    setAcceptancePromptOrderId(orderId);
  }

  async function loginWithPassword() {
    if (verifyingCode) return;
    if (telefonoError || contrasenaError) return;

    setVerifyingCode(true);
    setError('');
    setAuthMessage('');
    persistApiBase(storageKey, apiBase);

    if (v2Login) {
      try {
        const result = await v2Login(phone.trim(), password.trim());
        if (result) {
          setPassword('');
          const firstName = (typeof result.usuario.name === 'string' ? result.usuario.name : '').split(' ')[0] || 'negocio';
          pushToast('success', `¡Bienvenido de nuevo, ${firstName}! 👋`, 'Sesión iniciada. Tu tienda está lista: revisa tus pedidos y arranca el día con todo. 💪');
        } else {
          setError('No se pudo iniciar sesión.');
        }
      } catch (requestError) {
        setError(getRequestErrorMessage(requestError, 'No se pudo iniciar sesion.'));
      } finally {
        setVerifyingCode(false);
      }
      return;
    }

    try {
      const payload = await legacyRequestJson<AuthResponse>({
        apiBase,
        path: '/auth/restaurant-login',
        options: {
          method: 'POST',
          body: JSON.stringify({
            phone: phone.trim(),
            password: password.trim(),
          }),
        },
        fallbackMessage: 'No se pudo iniciar sesion.',
        retry: {
          attempts: 1,
          backoffMs: 300,
        },
      });

      if (payload.data.user.role !== 'RESTAURANT') {
        clearSession('La cuenta autenticada no pertenece a un restaurante.');
        return;
      }

      persistSession(payload.data.token, payload.data.user, payload.data.refreshToken);
      setPassword('');
      const firstName = (payload.data.user.name || '').split(' ')[0] || 'negocio';
      pushToast(
        'success',
        `¡Bienvenido de nuevo, ${firstName}! 👋`,
        'Sesión iniciada. Tu tienda está lista: revisa tus pedidos y arranca el día con todo. 💪',
      );
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo iniciar sesion.');
      setError(message);
      pushToast('error', 'Acceso denegado', message);
    } finally {
      setVerifyingCode(false);
    }
  }

  const loadDashboard = useCallback(async () => {
    // El montaje y la conexión inicial del socket pueden pedir la carga a la vez.
    // Una sola carga completa evita que una respuesta antigua invalide la más nueva.
    if (dashboardLoadInFlightRef.current) return;
    dashboardLoadInFlightRef.current = true;
    const ordersTicket = ordersSyncGateRef.current.begin();
    setLoading(true);
    setProfileLoadState('loading');
    setError('');
    persistApiBase(storageKey, apiBase);
    let dashboardOrdersFailed = false;

    try {
      const [profileData, ordersData, productsData, categoriesData, storeCategoriesData] = await Promise.all([
        apiRequestRef.current<SuccessResponse<RestaurantProfile>>({
          apiBase,
          path: '/restaurant-panel/perfil',
          token,
          fallbackMessage: 'No se pudo cargar el perfil del restaurante.',
          retry: {
            attempts: 2,
            backoffMs: 350,
          },
        }),
        fetchOrders().then((data) => {
          if (!data.success || !Array.isArray(data.data)) {
            dashboardOrdersFailed = true;
            throw new Error('Respuesta de pedidos no válida.');
          }
          if (ordersSyncGateRef.current.current(ordersTicket)) {
            setOrders(current => reconcileOrders(current, data.data));
            const nextQueue = reviewQueueIds(data.reviewQueue, data.data);
            setIncomingOrderQueue(current => sameReviewQueue(current, nextQueue) ? current : nextQueue);
            data.data.forEach(order => uncertainOrderIdsRef.current.delete(order.id));
            setOrderSyncError('');
          }
          return data;
        }, (requestError) => {
          dashboardOrdersFailed = true;
          throw requestError;
        }),
        apiRequestRef.current<SuccessResponse<ProductItem[]>>({
          apiBase,
          path: '/restaurant-panel/productos',
          token,
          fallbackMessage: 'No se pudieron cargar los productos.',
          retry: {
            attempts: 2,
            backoffMs: 350,
          },
        }),
        apiRequestRef.current<SuccessResponse<CategoryItem[]>>({
          apiBase,
          path: '/restaurant-panel/categorias',
          token,
          fallbackMessage: 'No se pudieron cargar las categorias.',
          retry: {
            attempts: 2,
            backoffMs: 350,
          },
        }),
        Promise.resolve({ data: [] as StoreCategoryItem[] }),
      ]);

      setProfile(profileData.data);
      setProfileLoadState('ready');
      if (ordersSyncGateRef.current.current(ordersTicket)) {
        // La instantánea de pedidos y cola ya se aplicó al resolver fetchOrders.
      }
      // Detectar llegadas de repartidor desde datos de la API
      {
        const arrived: Record<string, true> = {};
        for (const o of ordersData.data) {
          if (o.driverArrivedAt && o.isAcceptedByDriver) {
            arrived[o.id] = true;
          }
        }
        if (Object.keys(arrived).length > 0) {
          setDriverArrivedOrders((prev) => ({ ...prev, ...arrived }));
        }
      }
      setProducts(productsData.data);
      setCategories(categoriesData.data);
      setPlatformCategories(storeCategoriesData.data);
      setStoreDraft({
        name: profileData.data.name || '',
        description: profileData.data.description || '',
        seoTitle: profileData.data.seoTitle || '',
        seoDescription: profileData.data.seoDescription || '',
        address: (() => {
          const raw = profileData.data.address || '';
          if (/pendiente de registro|pendiente de configurac/i.test(raw.trim())) return '';
          return raw.replace(/, No\. .*$/, '');
        })(),
        houseNumber: (() => {
          const match = (profileData.data.address || '').match(/, No\. (.*)$/);
          const tail = match ? match[1] : '';
          return tail && !/pendiente de registro|pendiente de configurac/i.test(tail) ? tail : '';
        })(),
        latitude: profileData.data.latitude ? String(profileData.data.latitude) : '',
        longitude: profileData.data.longitude ? String(profileData.data.longitude) : '',
        contactPhone: profileData.data.contactPhone || '',
        email: profileData.data.email || '',
        logo: profileData.data.logo || '',
        coverImage: profileData.data.coverImage || '',
        hasOwnDelivery: profileData.data.hasOwnDelivery,
        supportsNetworkDelivery: false,
        pickupOnly: profileData.data.pickupOnly ?? false,
        minDeliveryTime: String(profileData.data.minDeliveryTime || ''),
        maxDeliveryTime: String(profileData.data.maxDeliveryTime || ''),
        deliveryFee: profileData.data.deliveryFee?.toString() || '',
        serviceFee: String(profileData.data.serviceFee ?? 0),
        deliveryRadius: profileData.data.deliveryRadius?.toString() || '',
        deliveryPricingModel: profileData.data.deliveryPricingModel === 'distance' ? 'distance' : 'fixed',
        deliveryBaseRate: profileData.data.deliveryBaseRate != null ? String(profileData.data.deliveryBaseRate) : '',
        deliveryPerKmRate: profileData.data.deliveryPerKmRate != null ? String(profileData.data.deliveryPerKmRate) : '',
        deliveryMinFee: profileData.data.deliveryMinFee != null ? String(profileData.data.deliveryMinFee) : '',
        deliveryMaxFee: profileData.data.deliveryMaxFee != null ? String(profileData.data.deliveryMaxFee) : '',
        maxCashOrder: profileData.data.maxCashOrder != null ? String(profileData.data.maxCashOrder) : '',
        acceptsCash: profileData.data.acceptsCash !== false,
        acceptsCard: profileData.data.acceptsCard === true,
        storeCategories: profileData.data.storeCategories?.map(sc => sc.category.id) || [],
        enableTicketPrinting: profileData.data.enableTicketPrinting ?? true,
        instagram: profileData.data.instagram || '',
        facebook: profileData.data.facebook || '',
        tiktok: profileData.data.tiktok || '',
        promoFreeDeliveryThreshold: profileData.data.promoFreeDeliveryThreshold?.toString() || '',
        promoMinOrderAmount: profileData.data.promoMinOrderAmount?.toString() || '',
        promoMinOrderPercent: profileData.data.promoMinOrderPercent?.toString() || '',
      });
      setOperatingHoursDraft(normalizeOperatingHours(profileData.data.operatingHours));

    } catch (requestError) {
      setProfile(null);
      setProfileLoadState('error');
      if (dashboardOrdersFailed && ordersSyncGateRef.current.current(ordersTicket)) {
        setOrderSyncError('No se pudieron sincronizar los pedidos. Se conservan los últimos datos confirmados.');
      }
      setProducts([]);
      setCategories([]);
        setOperatingHoursDraft(buildDefaultOperatingHours());
      setActiveSection('dashboard');
      const message = getRequestErrorMessage(requestError, 'No se pudo cargar el panel.');
      setError(message);
      if (isAuthRequestError(requestError)) {
        clearSessionRef.current('Tu sesion ya no es valida. Vuelve a iniciar sesion.');
        pushToast('error', 'Sesion expirada', 'Tu sesion ya no es valida. Vuelve a entrar al panel.');
      } else {
        pushToast(
          'error',
          isTransientRequestError(requestError) ? 'Sincronizacion incompleta' : 'Panel sin sincronizar',
          isTransientRequestError(requestError)
            ? `${message} Hubo reintentos automaticos y aun no fue posible resincronizar.`
            : message
        );
      }
    } finally {
      dashboardLoadInFlightRef.current = false;
      setLoading(false);
    }
  }, [apiBase, token, fetchOrders]);

  // El pull-to-refresh (listener nativo) usa esta referencia para evitar
  // dependencias circulares: siempre apunta al loadDashboard vigente.
  loadDashboardRef.current = loadDashboard;

  // Carga ligera solo de pedidos — para usar en eventos live sin recargar todo el panel
  const loadOrdersOnly = useCallback((): Promise<boolean> => {
    // Eventos del socket, retorno a primer plano y polling pueden coincidir.
    // Compartir la consulta evita que solicitudes redundantes se invaliden entre sí.
    if (ordersLoadFlightRef.current) return ordersLoadFlightRef.current;
    const ticket = ordersSyncGateRef.current.begin();
    const request = (async () => {
      try {
        const ordersData = await fetchOrders();
        if (!ordersData.success || !Array.isArray(ordersData.data)) throw new Error('Respuesta de pedidos no válida.');
        if (!ordersSyncGateRef.current.current(ticket)) return false;
        setOrders(current => ordersSyncGateRef.current.current(ticket) ? reconcileOrders(current, ordersData.data) : current);
        const nextQueue = reviewQueueIds(ordersData.reviewQueue, ordersData.data);
        setIncomingOrderQueue(current => sameReviewQueue(current, nextQueue) ? current : nextQueue);
        ordersData.data.forEach(order => uncertainOrderIdsRef.current.delete(order.id));
        setOrderSyncError('');
        const arrived: Record<string, true> = {};
        for (const order of ordersData.data) if (order.driverArrivedAt && order.isAcceptedByDriver) arrived[order.id] = true;
        if (Object.keys(arrived).length) setDriverArrivedOrders(previous => ({ ...previous, ...arrived }));
        return true;
      } catch (requestError) {
        if (ordersSyncGateRef.current.current(ticket)) {
          // Conservar la cola confirmada mientras se reintenta: vaciarla aquí
          // desmontaba el modal de pedido entrante y producía un flash visual.
          const reason = getRequestErrorMessage(requestError, 'No hubo respuesta del servidor.');
          setOrderSyncError(`No se pudieron sincronizar los pedidos: ${reason} Se muestran los últimos datos confirmados. Intentaremos actualizar de nuevo automáticamente.`);
        }
        return false;
      }
    })();
    let sharedRequest: Promise<boolean>;
    sharedRequest = request.finally(() => { if (ordersLoadFlightRef.current === sharedRequest) ordersLoadFlightRef.current = null; });
    ordersLoadFlightRef.current = sharedRequest;
    return sharedRequest;
  }, [fetchOrders]);

  // En primer plano, FCM también actúa como ruta de recuperación si Socket.IO
  // perdió el evento. Consultamos el estado autoritativo; no confiamos en el
  // payload parcial ni generamos una segunda alerta por el mismo pedido.
  useEffect(() => {
    if (!token || sessionUser?.role !== 'RESTAURANT' || !isNativePlatform()) return;
    return onNativePushReceived((message) => {
      if (message.data?.orderId || /pedido/i.test(message.title || '')) {
        void loadOrdersOnly();
      }
    });
  }, [token, sessionUser?.role, loadOrdersOnly]);

  const refreshOrders = useCallback(async () => {
    if (refreshOrdersFlightRef.current) return;
    refreshOrdersFlightRef.current = true;
    setRefreshingOrders(true);
    try { await loadOrdersOnly(); } finally { refreshOrdersFlightRef.current = false; setRefreshingOrders(false); }
  }, [loadOrdersOnly]);

  useEffect(() => {
    if (!orderSyncError || !token || sessionUser?.role !== 'RESTAURANT') return;
    const retry = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void loadOrdersOnly();
    };
    const timer = window.setInterval(retry, 15000);
    window.addEventListener('online', retry);
    return () => { window.clearInterval(timer); window.removeEventListener('online', retry); };
  }, [orderSyncError, token, sessionUser?.role, loadOrdersOnly]);

  const loadChatMessages = useCallback(async (orderId: string, signal: AbortSignal) => {
    if (!token) return;
    setLoadingChat(true);
    try {
      const response = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, `/orders/${orderId}/messages`, {
        signal,
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });
      const data = await response.json();
      if (!signal.aborted && data.success) {
        setChatMessages(data.messages);
      }
    } catch (err) {
      if (!signal.aborted) console.error('Error loading chat messages:', err);
    } finally {
      if (!signal.aborted) setLoadingChat(false);
    }
  }, [apiBase, token, authenticatedTransport]);

  const sendChatMessage = async (orderId: string) => {
    if (!token || !orderId || !chatInput.trim() || sendingChatMessage) return;
    const currentInput = chatInput;
    setChatInput('');
    setSendingChatMessage(true);

    try {
      const response = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, `/orders/${orderId}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ content: currentInput }),
      });
      const data = await response.json();
      if (data.success) {
        setChatMessages((prev) => [...prev, data.message]);
        // Mensaje enviado correctamente, no reproducimos sonido para el emisor
      } else {
        setChatInput(currentInput);
        pushToast('error', 'Error al enviar mensaje', 'Ocurrió un problema.');
      }
    } catch (err) {
      console.error('Error sending chat message:', err);
      setChatInput(currentInput);
      pushToast('error', 'Error de red', 'No se pudo enviar el mensaje.');
    } finally {
      setSendingChatMessage(false);
    }
  };


  useEffect(() => {
    if (!v2) return;
    const { ui, store } = v2;
    const socketAdapter = createRestaurantSessionV2Socket({
      read: () => ui.read(),
      refresh: async generation => {
        try {
          const result = await store.refreshResult(generation, async input => {
            const controller = new AbortController();
            const timeout = window.setTimeout(() => controller.abort(), 15000);
            try {
              const response = await fetch(`${defaultApiBase.replace(/\/+$/, '')}/auth/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...input, activity: hasRecentUserActivity() }),
                signal: controller.signal,
              });
              const body = await response.json().catch(() => null);
              return { status: response.status, body };
            } finally {
              window.clearTimeout(timeout);
            }
          });
          return result.status === 'refreshed' ? result.session : null;
        } finally {
          // El adaptador debe terminar su reconexión de refresh antes de que
          // la notificación al resto de la UI vuelva a sincronizar el socket.
          window.setTimeout(() => ui.synchronize(), 0);
        }
      },
      close: async snapshot => {
        try { await store.closeIfCurrent(snapshot); }
        finally { ui.synchronize(); }
      },
      createSocket: socketToken => {
        const snapshot = ui.read();
        const current = () => {
          const latest = ui.read();
          return !!snapshot && !!latest && snapshot.generation === latest.generation &&
            snapshot.revision === latest.revision && latest.token === socketToken;
        };
        const socket = io(getWingslabSocketUrl(), {
          path: '/socket.io', transports: ['websocket', 'polling'],
          autoConnect: false, reconnection: false, auth: { token: socketToken },
        });
        socketRef.current = socket;
        setSocketStatus('connecting');
        socket.on('connect', () => { if (current()) handleConnectRef.current?.(); });
        socket.on('disconnect', () => {
          if (socketRef.current === socket) {
            socketRef.current = null;
            setSocketStatus('reconnecting');
          }
        });
        socket.on('connect_error', () => { if (current()) setSocketStatus('reconnecting'); });
        for (const eventName of liveEvents) {
          socket.on(eventName, payload => { if (current()) handleLiveEventRef.current?.(eventName, payload); });
        }
        socket.on('restaurant:open_reminder', () => { if (current()) { pushToast('info', '¡Es hora de abrir! ⏰', 'Tu horario de apertura ha llegado. Por favor abre tu restaurante.'); void playIncomingAlertCurrentRef.current(); } });
        socket.on('restaurant:late_open_reminder', () => { if (current()) { pushToast('error', 'Apertura Tardía ⚠️', 'Ya pasaron 15 minutos de tu hora de apertura. Tienes clientes esperando.'); void playIncomingAlertCurrentRef.current(); } });
        socket.on('restaurant:close_prompt', () => { if (current()) { setShowClosePromptModal(true); void playIncomingAlertCurrentRef.current(); } });
        socket.on('restaurant:auto_closed', () => { if (current()) { pushToast('error', 'Auto-Cierre 💤', 'Tu restaurante se cerró automáticamente tras 10 minutos de inactividad después de tu hora de cierre.'); void loadDashboardCurrentRef.current(); } });
        socket.on('restaurant:auto_closed_inactivity', () => { if (current()) { pushToast('info', 'Hicimos una pausa ☕', 'Un pedido no se respondió a tiempo y se canceló. Pusimos tu negocio en pausa para que nadie más tenga que esperar. Reabre cuando quieras.'); void loadDashboardCurrentRef.current(); } });
        socket.on('order:overdue', payload => { if (current()) { pushToast('error', 'Pedido rezagado ⚠️', `Pedido ${payload?.orderReference || ''} lleva ${payload?.minutesOverdue ?? 0} min de retraso. Agrega tiempo o reprograma la entrega.`); void playOverdueAlertCurrentRef.current(); void loadOrdersOnlyCurrentRef.current(); } });
        socket.on('order:scheduled', payload => { if (current()) { pushToast('info', 'Pedido programado 📅', Number.isSafeInteger(payload?.dailyCounter) && payload.dailyCounter > 0 ? `Pedido #${payload.dailyCounter} programado. Aparecerá en tu lista de pedidos.` : 'Tienes un nuevo pedido programado. Aparecerá en tu lista de pedidos.'); void loadOrdersOnlyCurrentRef.current(); } });
        socket.on('order_chat:message_received', payload => {
          if (!current()) return;
          void playChatPopSoundCurrentRef.current();
          if (payload.orderId === selectedOrderForTicketIdRef.current) {
            setChatMessages(prev => prev.some(msg => msg.id === payload.id) ? prev : [...prev, payload]);
          } else {
            setUnreadMessagesMap(prev => ({ ...prev, [payload.orderId]: (prev[payload.orderId] || 0) + 1 }));
          }
        });
        return socket;
      },
    });
    const detach = attachRestaurantSessionV2UiSocket(ui, socketAdapter);
    return () => {
      detach();
      socketRef.current = null;
    };
  }, [v2?.ui, v2?.store, v2?.session.generation]);

  useEffect(() => {
    if (!token || sessionUser?.role !== 'RESTAURANT') {
      return;
    }

    void loadDashboard();
  }, [loadDashboard, token, sessionUser?.id, sessionUser?.role]);

  // Cargar mensajes de chat en tiempo real cuando se abre un ticket o se cambia a la pestaña de chat
  useEffect(() => {
    if (activeTicketTab === 'chat' && selectedOrderForTicket?.id) {
      const controller = new AbortController();
      setChatMessages([]);
      void loadChatMessages(selectedOrderForTicket.id, controller.signal);
      return () => controller.abort();
    }
  }, [selectedOrderForTicket?.id, activeTicketTab, loadChatMessages]);


  // Sincronizar reactivamente el pedido seleccionado en el modal de comanda cuando cambian los pedidos en tiempo real
  useEffect(() => {
    if (selectedOrderForTicket) {
      const updated = orders.find((o) => o.id === selectedOrderForTicket.id);
      if (updated && updated !== selectedOrderForTicket) {
        setSelectedOrderForTicket(updated);
      }
    }
  }, [orders, selectedOrderForTicket]);

  useEffect(() => {
    if (selectedOrderForEtaExtension) {
      const updated = orders.find((o) => o.id === selectedOrderForEtaExtension.id);
      if (updated !== selectedOrderForEtaExtension) {
        setSelectedOrderForEtaExtension(updated || null);
      }
    }
  }, [orders, selectedOrderForEtaExtension]);

  // Stable refs for event callbacks to prevent stale closures and avoid recreating WebSocket connections
  const handleConnectRef = useRef<() => void>();
  const handleLiveEventRef = useRef<(eventName: any, payload: any) => void>();
  const socketRef = useRef<any>(null);
  const loadDashboardCurrentRef = useRef(loadDashboard);
  loadDashboardCurrentRef.current = loadDashboard;
  const loadOrdersOnlyCurrentRef = useRef(loadOrdersOnly);
  loadOrdersOnlyCurrentRef.current = loadOrdersOnly;
  const refreshReviewQueueAfterEvent = async () => {
    ordersSyncGateRef.current.invalidate();
    // No vaciar incomingOrderQueue antes de consultar: el modal debe permanecer
    // montado mientras llega la respuesta autoritativa. Vaciar la cola aquí
    // desmontaba y remontaba el modal en cada evento/reconexión (flashazo).
    // Un GET iniciado antes del evento puede traer una instantánea anterior.
    const inFlight = ordersLoadFlightRef.current || ordersRequestFlightRef.current;
    if (inFlight) await inFlight.catch(() => undefined);
    await loadOrdersOnly();
  };
  const playIncomingAlertCurrentRef = useRef(playIncomingOrderAlert);
  playIncomingAlertCurrentRef.current = playIncomingOrderAlert;
  const playOverdueAlertCurrentRef = useRef(playOverdueAlert);
  playOverdueAlertCurrentRef.current = playOverdueAlert;
  const playChatPopSoundCurrentRef = useRef(playChatPopSound);
  playChatPopSoundCurrentRef.current = playChatPopSound;
  // Debounce timer para eventos ráfaga
  const liveEventDebounceRef = useRef<any>(null);

  // Sync refs on every render
  handleConnectRef.current = () => {
    setSocketStatus('connected');
    setSocketAttempts(0);
    if (socketRef.current) {
      if (process.env.NODE_ENV !== 'production') {
        debugLog('[Socket] Conectado. Socket ID:', socketRef.current.id, '| Uniéndome al room RESTAURANT:', sessionUser?.id);
      }
      if (sessionUser) {
        socketRef.current.emit('join-room', sessionUser.id, 'RESTAURANT');
      }
    }
    // Al conectar/reconectar solo se refrescan pedidos: el perfil y el catálogo
    // no necesitan una carga completa por cada reconexión del socket.
    void refreshReviewQueueAfterEvent();
  };

  handleLiveEventRef.current = (eventName: any, payload: any) => {
    if (process.env.NODE_ENV !== 'production') {
      debugLog('[Socket] Live event procesando:', eventName, payload);
    }
    const liveEventKey = buildLiveEventKey(eventName, payload);

    if (seenLiveEventKeysRef.current.has(liveEventKey)) {
      if (['order:created', 'order:queue-next', 'order:accepted', 'order:rejected'].includes(eventName)) {
        void refreshReviewQueueAfterEvent();
      }
      if (process.env.NODE_ENV !== 'production') {
        debugLog('[Socket] Evento duplicado ignorado. Key:', liveEventKey);
      }
      return;
    }

    seenLiveEventKeysRef.current.add(liveEventKey);
    if (seenLiveEventKeysRef.current.size > 40) {
      const first = seenLiveEventKeysRef.current.values().next().value;
      if (first) seenLiveEventKeysRef.current.delete(first);
    }

    if (['order:queue-next', 'order:accepted', 'order:rejected', 'order:preparing', 'order:ready', 'order:delivery-assigned', 'order:in-transit', 'order:delivered', 'order:driver-arrived'].includes(eventName)) {
      // Another tab of this restaurant committed the change: re-read the
      // authoritative list instead of trusting a partial payload.
      void refreshReviewQueueAfterEvent();
      return;
    }




    if (eventName === 'order:created') {
      // Una consulta ya iniciada puede haber tomado su instantánea antes del
      // pedido. Esperarla y volver a consultar evita perder el aviso hasta el
      // siguiente sondeo de respaldo.
      void refreshReviewQueueAfterEvent();
    }

    if (eventName === 'order:driver-arrived-restaurant' && payload.orderId) {
      setDriverArrivedOrders((prev) => ({ ...prev, [payload.orderId!]: true }));
      void playDriverArrivedAlert();
      if (payload.isSupportDelivery) {
        if (payload.driverName) {
          setSupportAliadoNamesByOrder((prev) => ({ ...prev, [payload.orderId!]: payload.driverName }));
        }
        pushToast('info', '🛵 Repartidor de apoyo',
          payload.driverName
            ? `${payload.driverName} llegó a tu local. Entrégalo para iniciar la entrega.`
            : 'El repartidor de apoyo llegó a tu local. Entrégalo para iniciar la entrega.');
      }
    }

    if (eventName === 'order:driver-auto-unassigned' && payload.orderId) {
      // El repartidor no aceptó a tiempo y fue desvinculado: refrescar pedidos
      // para que reaparezcan las opciones de reasignar / apoyo / entrega propia.
      setDriverArrivedOrders((prev) => {
        const next = { ...prev };
        delete next[payload.orderId!];
        return next;
      });
      void loadOrdersOnly();
    }

    if (eventName === 'order:picked-up' && payload.orderId) {
      setDriverArrivedOrders((prev) => {
        const next = { ...prev };
        delete next[payload.orderId!];
        return next;
      });
    }

    const liveMessage = buildRestaurantLiveMessage(eventName, payload);
    setAuthMessage(liveMessage);
    pushToast('info', 'Actualizacion live', liveMessage);

    // Debounce: solo refrescar pedidos, no todo el panel
    // Si llegan múltiples eventos en 2s, se coalescen en una sola llamada
    if (liveEventDebounceRef.current) {
      clearTimeout(liveEventDebounceRef.current);
    }
    liveEventDebounceRef.current = setTimeout(() => {
      liveEventDebounceRef.current = null;
      void loadOrdersOnly();
    }, 2000);
  };

  useEffect(() => {
    if (v2) return;
    if (!token || sessionUser?.role !== 'RESTAURANT') {
      if (socketRef.current) {
        if (process.env.NODE_ENV !== 'production') {
          debugLog('[Socket] Limpiando/desconectando socket por cambio de sesión.');
        }
        socketRef.current.disconnect();
        socketRef.current = null;
        setSocketStatus('idle');
      }
      return;
    }

    // Always disconnect stale socket on re-mount (handles Fast Refresh)
    if (socketRef.current) {
      if (process.env.NODE_ENV !== 'production') {
        debugLog('[Socket] Cerrando socket previo por re-montaje.');
      }
      socketRef.current.removeAllListeners();
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    setSocketStatus('connecting');
    const getSocketToken = () => readStoredSession(storageKey).token || '';
    const socket = io(getWingslabSocketUrl(), {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      auth: { token: getSocketToken() },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      if (handleConnectRef.current) {
        handleConnectRef.current();
      }
    });

    const handleReconnectAttempt = (attempt: number) => {
      socket.auth = { token: getSocketToken() };
      setSocketStatus('reconnecting');
      setSocketAttempts(attempt);
    };
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    const stopRecovery = installSocketRecovery({ apiBase, storageKey, socket, isActive: () => socketRef.current === socket, onLoggedOut: () => clearSessionRef.current('Tu sesión expiró. Vuelve a iniciar sesión.'), onStatus: setSocketStatus });

    socket.on('disconnect', (reason) => {
      if (reason !== 'io client disconnect') {
        setSocketStatus('reconnecting');
        return;
      }
      setSocketStatus('idle');
    });

    socket.on('connect_error', (err) => {
      // Token expirado/inválido: cortar el bucle de reconexión y forzar el
      // flujo de sesión expirada en vez de reintentar indefinidamente.
      if (String((err as Error)?.message || '').includes('UNAUTHORIZED')) {
        return;
      }
      // Fallo de conexión (red, servidor caído, DNS). Marcamos el estado para
      // que el polling de respaldo recargue pedidos mientras socket.io reintenta.
      setSocketStatus('reconnecting');
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[Socket] connect_error:', err?.message || err);
      }
    });

    // Debug: escuchar CUALQUIER evento que llegue
    if (process.env.NODE_ENV !== 'production') {
      socket.onAny((eventName: string, ...args: unknown[]) => {
        debugLog('[Socket] Evento recibido:', eventName, JSON.stringify(args).slice(0, 300));
      });
    }

    for (const eventName of liveEvents) {
      socket.on(
        eventName,
        (payload: { orderId?: string; orderReference?: string; customerName?: string; status?: string }) => {
          if (handleLiveEventRef.current) {
            handleLiveEventRef.current(eventName, payload);
          }
        }
      );
    }

    socket.on('restaurant:open_reminder', () => {
      pushToast('info', '¡Es hora de abrir! ⏰', 'Tu horario de apertura ha llegado. Por favor abre tu restaurante.');
      void playIncomingAlertCurrentRef.current();
    });

    socket.on('restaurant:late_open_reminder', () => {
      pushToast('error', 'Apertura Tardía ⚠️', 'Ya pasaron 15 minutos de tu hora de apertura. Tienes clientes esperando.');
      void playIncomingAlertCurrentRef.current();
    });

    socket.on('restaurant:close_prompt', () => {
      setShowClosePromptModal(true);
      void playIncomingAlertCurrentRef.current();
    });

    socket.on('restaurant:auto_closed', () => {
      pushToast('error', 'Auto-Cierre 💤', 'Tu restaurante se cerró automáticamente tras 10 minutos de inactividad después de tu hora de cierre.');
      void loadDashboardCurrentRef.current();
    });

    socket.on('restaurant:auto_closed_inactivity', () => {
      pushToast('info', 'Hicimos una pausa ☕', 'Un pedido no se respondió a tiempo y se canceló. Pusimos tu negocio en pausa para que nadie más tenga que esperar. Reabre cuando quieras.');
      void loadDashboardCurrentRef.current();
    });

    socket.on('order:overdue', (payload: any) => {
      pushToast('error', 'Pedido rezagado ⚠️', `Pedido ${payload?.orderReference || ''} lleva ${payload?.minutesOverdue ?? 0} min de retraso. Agrega tiempo o reprograma la entrega.`);
      void playOverdueAlertCurrentRef.current();
      void loadOrdersOnlyCurrentRef.current();
    });

    // Un pedido programado aparece en la lista de inmediato, pero NO entra en
    // la cola de revisión hasta que el backend lo libera al abrir el negocio.
    socket.on('order:scheduled', (payload: { dailyCounter?: number | null } | undefined) => {
      pushToast('info', 'Pedido programado 📅', Number.isSafeInteger(payload?.dailyCounter) && (payload?.dailyCounter ?? 0) > 0
        ? `Pedido #${payload!.dailyCounter} programado. Aparecerá en tu lista de pedidos.`
        : 'Tienes un nuevo pedido programado. Aparecerá en tu lista de pedidos.');
      void loadOrdersOnlyCurrentRef.current();
    });


    // Zombie socket detection: si no se reciben eventos en 90s, refrescar datos
    let lastEventTime = Date.now();
    const healthCheckInterval = setInterval(() => {
      if (socket.connected && document.visibilityState !== 'hidden') {
        const idleTime = Date.now() - lastEventTime;
        if (idleTime > 90000) {
        if (process.env.NODE_ENV !== 'production') {
          console.debug('[Socket] Sin eventos en 90s; recargando pedidos por seguridad.');
        }
          void loadOrdersOnlyCurrentRef.current();
          lastEventTime = Date.now();
        }
      }
    }, 60000);
    socket.onAny(() => { lastEventTime = Date.now(); });

    socket.on('order_chat:message_received', (payload: any) => {
      // Play pop notification sound
      void playChatPopSoundCurrentRef.current();

      if (payload.orderId === selectedOrderForTicketIdRef.current) {
        setChatMessages((prev) => {
          if (prev.some((msg) => msg.id === payload.id)) return prev;
          return [...prev, payload];
        });
      } else {
        setUnreadMessagesMap((prev) => ({
          ...prev,
          [payload.orderId]: (prev[payload.orderId] || 0) + 1,
        }));
      }
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // El audio se reanuda únicamente desde un gesto real del usuario;
        // warmup() sin gesto crea un AudioContext bloqueado y Chrome avisa.
        void loadOrdersOnlyCurrentRef.current();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopRecovery();
      clearInterval(healthCheckInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [apiBase, token, sessionUser?.id, sessionUser?.role]);

  // Respaldo anti-inconsistencia: cuando el socket está caído, ningún evento live
  // llega y el zombie-detection (que requiere socket.connected) tampoco corre.
  // Este polling refresca las órdenes para que el panel nunca muestre datos viejos.
  useForegroundPolling(() => {
    if (token && sessionUser?.role === 'RESTAURANT') {
      if (!socketRef.current || socketRef.current.disconnected) {
        void loadOrdersOnly();
      }
    }
  });

  // Warmup global por gesto + cleanup del contexto de audio compartido.
  useEffect(() => {
    if (!isOrderAlertSoundEnabled || orderAlertAudioState === 'unsupported') {
      return;
    }
    const uninstallPreload = preloadOnFirstInteraction(['notifica', 'mensaje', 'llegue', 'rezagado']);
    const uninstallWarmup = installWarmupListeners();
    const uninstallVisibility = installVisibilityResumeListener();
    return () => {
      uninstallPreload();
      uninstallWarmup();
      uninstallVisibility();
    };
  }, [isOrderAlertSoundEnabled, orderAlertAudioState]);

  useEffect(() => {
    if (orderAlertAudioState === 'ready') {
      hasShownOrderAlertBlockedToastRef.current = false;
    }
  }, [orderAlertAudioState]);

  useEffect(() => {
    return () => {
      stopAll();
      reset();
    };
  }, []);

  const activeIncomingOrderId = activeIncomingOrder?.id;
  useEffect(() => {
    if (!activeIncomingOrderId || !isOrderAlertSoundEnabled) {
      return;
    }

    // La alarma continua nativa se confirma con una consulta al plugin: este
    // bucle web solo se monta si el nativo NO está sonando. En navegador/PWA la
    // respuesta es false y el bucle queda igual que hasta ahora; en la APK es
    // la alternativa cuando el nativo no está disponible o no ha iniciado.
    let cancelled = false;

    void nativeAlarmHandlesSound().then((nativeRinging) => {
      if (cancelled || nativeRinging) return;
      const ring = () => { if (!cancelled) void playIncomingOrderAlert(false, () => !cancelled); };
      startWebRepeatAlarm(ring);
      ring();
    });

    return () => {
      cancelled = true;
      stopWebRepeatAlarm();
    };
  }, [activeIncomingOrderId, isOrderAlertSoundEnabled, playIncomingOrderAlert]);

  // Si llegó un pedido mientras el audio seguía bloqueado por la política de
  // autoplay, el primer toque debe desbloquear y sonar de inmediato (sin
  // esperar al siguiente tick del bucle de 3 s).
  useEffect(() => {
    if (!activeIncomingOrderId || !isOrderAlertSoundEnabled || orderAlertAudioState === 'ready') {
      return;
    }
    let cancelled = false;
    const unlockAndRing = () => {
      void warmOrderAlertAudio().then((unlocked) => {
        if (!cancelled && unlocked) {
          void playIncomingOrderAlert(false, () => !cancelled);
        }
      });
    };
    window.addEventListener('pointerdown', unlockAndRing, { passive: true, once: true });
    window.addEventListener('touchstart', unlockAndRing, { passive: true, once: true });
    window.addEventListener('keydown', unlockAndRing, { passive: true, once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', unlockAndRing);
      window.removeEventListener('touchstart', unlockAndRing);
      window.removeEventListener('keydown', unlockAndRing);
    };
  }, [activeIncomingOrderId, isOrderAlertSoundEnabled, orderAlertAudioState, warmOrderAlertAudio, playIncomingOrderAlert]);

  // Detener la alarma nativa cuando el usuario navega a un pedido que ya no
  // requiere atención (estado distinto de PENDING/CONFIRMED). Cubre el caso de
  // pedidos resueltos desde otro dispositivo.
  useEffect(() => {
    const pendingId = pendingNotificationOrderIdRef.current;
    if (!pendingId) return;
    const order = orders.find((o) => o.id === pendingId);
    if (order && order.status !== 'PENDING' && order.status !== 'CONFIRMED') {
      stopNativeOrderAlarm(pendingId);
      pendingNotificationOrderIdRef.current = null;
    }
  }, [orders]);

  // Screen Wake Lock: keep display on while the app is open
  useEffect(() => {
    async function acquireWakeLock() {
      try {
        if (isNativePlatform()) {
          nativeKeepAwake();
          return;
        }
        if ('wakeLock' in navigator && !wakeLockRef.current) {
          wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
        }
      } catch {}
    }

    async function releaseWakeLock() {
      try {
        if (isNativePlatform()) {
          nativeAllowSleep();
          return;
        }
        if (wakeLockRef.current) {
          await wakeLockRef.current.release();
          wakeLockRef.current = null;
        }
      } catch {}
    }

    void acquireWakeLock();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      } else {
        void releaseWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void releaseWakeLock();
    };
  }, []);

  useEffect(() => {
    const updateRootClock = () => {
      setKitchenClockNow(Date.now());
    };

    updateRootClock();
    let timer = window.setInterval(updateRootClock, 15000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        updateRootClock();
        if (!timer) {
          timer = window.setInterval(updateRootClock, 15000);
        }
      } else {
        if (timer) {
          window.clearInterval(timer);
          timer = 0;
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (timer) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!activeIncomingOrderId) {
      setIsSelectingPrepTime(false);
      setIsScheduledMode(false);
      setScheduledDeliveryDate('');
      setScheduledDeliveryTime('');
      setScheduledMeridiem('PM');
      return;
    }

    setIsSelectingPrepTime(false);
    setIsScheduledMode(false);
    setScheduledDeliveryDate('');
    setScheduledDeliveryTime('');
    setScheduledMeridiem('PM');
    // El countdown vive en <IncomingOrderCountdown> (timer aislado) para no
    // re-renderizar toda la página cada segundo.
  }, [activeIncomingOrderId]);

  async function runOrderAction(
    orderId: string,
    actionKey: keyof typeof restaurantActionMap,
    options?: {
      preparationTimeMinutes?: PreparationPresetMinutes;
      scheduledDeliveryAt?: string;
      customerScheduled?: boolean;
      preserveFailedAction?: boolean;
      silentSuccess?: boolean;
      pin?: string;
      emergencyReason?: string;
      cashReceived?: boolean;
    }
  ) {
    const isSessionCurrent = captureSessionGuard();
    if (!isSessionCurrent()) return;
    if (uncertainOrderIdsRef.current.has(orderId)) {
      setOrderSyncError('Consulta el estado real del pedido antes de volver a operar.');
      void loadOrdersOnly();
      return;
    }
    const initialStatus = ordersRef.current.find(order => order.id === orderId)?.status;
    if (!initialStatus || !restaurantOrderActionAllowed(initialStatus, actionKey)) {
      setError('El estado confirmado del pedido no permite esta acción. Actualiza los pedidos.');
      return;
    }
    if (!orderActionFlightRef.current.acquire(orderId)) return;
    const action = restaurantActionMap[actionKey];
    setActiveActionKey(`${orderId}:${actionKey}`);
    setError('');
    setAuthMessage('');

    // Al aceptar o rechazar, la alarma continua nativa ya no debe sonar: se
    // corta al instante, sin esperar al push de "stop" del backend.
    if (actionKey === 'accept' || actionKey === 'reject') {
      stopNativeOrderAlarm(orderId);
    }

    const preserveFailedAction = options?.preserveFailedAction ?? true;
    const silentSuccess = options?.silentSuccess ?? false;
    const preparationTimeMinutes = options?.preparationTimeMinutes;
    const scheduledDeliveryAt = options?.scheduledDeliveryAt;

    if (actionKey === 'accept' || actionKey === 'reject') {
      ordersSyncGateRef.current.invalidate();
    }

    // Optimistic UI: al solicitar apoyo, el panel de "esperando respuesta" debe
    // aparecer de inmediato (el evento de socket puede tardar o no llegar).
    if (actionKey === 'solicitarApoyo') {
      setOrders((current) =>
        current.map((o) =>
          o.id === orderId
            ? {
                ...o,
                isSupportRequested: true,
                supportRequestedAt: new Date().toISOString(),
                supportAttempts: (o.supportAttempts ?? 0) + 1,
              }
            : o
        )
      );
      setSupportNotifyByOrder((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    }

    if (orderId.startsWith('mock-order-')) {
      orderActionFlightRef.current.release(orderId);
      setOrders((current) =>
        current.map((o) => {
          if (o.id !== orderId) return o;

          let nextStatus: OrderStatus = o.status;
          let preparationDeadlineAt = o.preparationDeadlineAt;
          let driver = o.driver;
          let noDriversAvailable = o.noDriversAvailable;

          if (actionKey === 'accept') {
            nextStatus = 'PREPARING';
            const prepMinutes = preparationTimeMinutes ?? 15;
            preparationDeadlineAt = new Date(Date.now() + prepMinutes * 60 * 1000).toISOString();
          } else if (actionKey === 'reject') {
            nextStatus = 'REJECTED';
          } else if (actionKey === 'ready') {
            nextStatus = 'READY';
          } else if (actionKey === 'asumirReparto') {
            nextStatus = 'IN_TRANSIT';
          } else if (actionKey === 'delivered') {
            nextStatus = 'DELIVERED';
          } else if (actionKey === 'quitarRepartidor') {
            nextStatus = 'READY';
            driver = null;
          } else if (actionKey === 'solicitarApoyo') {
            noDriversAvailable = false;
          } else if (actionKey === 'marcarRecogido') {
            nextStatus = 'COMPLETED';
          } else if (actionKey === 'cancel') {
            nextStatus = 'CANCELLED';
          }

          return {
            ...o,
            status: nextStatus,
            preparationTimeMinutes: actionKey === 'accept' ? (preparationTimeMinutes ?? 15) : o.preparationTimeMinutes,
            preparationDeadlineAt,
            driver,
            noDriversAvailable,
            cashPaymentConfirmedAt: actionKey === 'confirmarPagoEfectivo' ? new Date().toISOString() : o.cashPaymentConfirmedAt,
          };
        })
      );

      if (actionKey === 'accept') {
        setAcceptancePromptOrderId(null);
      }
      if (actionKey === 'accept' || actionKey === 'reject') {
        setIncomingOrderQueue(current => withoutReviewQueueOrder(current, orderId));
      }

      setAuthMessage(
        actionKey === 'reject'
          ? 'Pedido de simulación rechazado.'
          : actionKey === 'accept'
            ? `Pedido de simulación aceptado. Preparacion estimada: ${preparationTimeMinutes ?? 15} min.`
            : `Acción de simulación "${action.label}" completada.`
      );

      triggerHaptic([30, 50, 30]);
      pushToast(
        'success',
        `Simulación: ${action.label}`,
        actionKey === 'reject'
          ? 'Se rechazó el pedido simulado.'
          : actionKey === 'accept'
            ? `El pedido simulado ahora está en cocina con ${preparationTimeMinutes ?? 15} min de preparación.`
            : `Simulación de "${action.label}" realizada con éxito.`
      );

      setActiveActionKey(null);
      return;
    }

    try {
      const res = await requestJson<SuccessResponse<any>>({
        apiBase,
        path: `/restaurant-panel/pedidos/${orderId}/${action.path}`,
        token,
        options: {
          method: 'PATCH',
          ...(actionKey === 'accept'
            ? {
              body: JSON.stringify({
                ...(!options?.customerScheduled ? { preparationTimeMinutes: preparationTimeMinutes ?? 15 } : {}),
                ...(scheduledDeliveryAt ? { scheduledDeliveryAt } : {}),
              }),
            }
            : actionKey === 'delivered' && options?.emergencyReason
            ? { body: JSON.stringify({ emergency: true, reason: options.emergencyReason, cashReceived: options.cashReceived }) }
            : actionKey === 'handover'
            ? {
              body: JSON.stringify({
                pin: options?.pin,
              }),
            }
            : {}),
        },
        fallbackMessage: `No se pudo ejecutar la accion "${action.label}".`,
        retry: {
          attempts: 0,
          backoffMs: 400,
        },
      });

      if (!isSessionCurrent()) return;
      if (!res.success || res.data?.id !== orderId || res.data?.status !== restaurantOrderTargetStatus(actionKey, Boolean(options?.scheduledDeliveryAt))) {
        throw new Error('La respuesta no confirmó el estado esperado. Consulta el pedido antes de reintentar.');
      }
      ordersSyncGateRef.current.invalidate();
      if (actionKey === 'accept' || actionKey === 'reject') {
        // Liberar solo este pedido de forma optimista: el siguiente ya conocido
        // aparece de inmediato sin vaciar la cola ni mostrar un hueco.
        setIncomingOrderQueue(current => withoutReviewQueueOrder(current, orderId));
      }
      setOrders(current => current.map(order => order.id === orderId ? mergeConfirmedOrder(order, res.data) : order));
      if (actionKey === 'accept' && profile?.enableTicketPrinting) {
        const existing = ordersRef.current.find(order => order.id === orderId);
        const ticket = existing ? mergeConfirmedOrder(existing, res.data) : res.data;
        void handlePrintTicket(ticket);
      }

      if (actionKey === 'asumirReparto' && res?.data?.deliveryToken) {
        setActiveQrCodeData({
          token: res.data.deliveryToken.token,
          orderReference: res.data.orderReference,
          id: orderId,
          url: res.data.deliveryToken.url,
        });
      }

      await refreshReviewQueueAfterEvent();
      if (!isSessionCurrent()) return;
      if (actionKey === 'accept') {
        setAcceptancePromptOrderId(null);
      } else if (actionKey === 'handover') {
        setHandoverPromptOrderId(null);
        setHandoverPinInput('');
      }
      setAuthMessage(
        silentSuccess && actionKey === 'reject'
          ? 'El pedido vencido se rechazo automaticamente.'
          : actionKey === 'accept'
            ? options?.customerScheduled ? 'Pedido programado aceptado con la hora solicitada por el cliente.' : `Pedido aceptado. Preparacion estimada: ${preparationTimeMinutes ?? 15} min.`
            : action.successMessage
      );
      setLastFailedAction(null);
      triggerHaptic([30, 50, 30]); // Double vibration
      pushToast(
        'success',
        silentSuccess && actionKey === 'reject' ? 'Pedido vencido' : action.label,
        silentSuccess && actionKey === 'reject'
          ? 'Se rechazo automaticamente un pedido pendiente al vencer los 2 minutos.'
          : actionKey === 'accept'
            ? options?.customerScheduled ? 'Se conservó la hora solicitada por el cliente.' : `El cliente ya verá una entrega estimada con ${preparationTimeMinutes ?? 15} min de preparacion.`
            : action.successMessage
      );
      return true;
    } catch (requestError) {
      if (!isSessionCurrent()) return;
      const message = getRequestErrorMessage(requestError, `No se pudo ejecutar ${action.label}.`);

      // A mutation is never blindly retried. First verify the authoritative result.
      let retryVerifiedSafe = false;
      // Verificar si la accion realmente se aplicó en el servidor a pesar del error de red
      // (el servidor pudo procesar el PATCH pero la respuesta HTTP no llegó al cliente)
      try {
        const verifyRes = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, `/restaurant-panel/pedidos/${orderId}`, {
          headers: { authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!isSessionCurrent()) return;
        if (verifyRes.ok) {
          const verifyData = await verifyRes.json();
          if (!isSessionCurrent()) return;
          const currentStatus: string | undefined = verifyData?.data?.status || verifyData?.status;
          const expectedStatuses: Record<string, string[]> = {
            accept: ['CONFIRMED'],
            preparing: ['PREPARING'],
            ready: ['READY'],
            reject: ['REJECTED', 'CANCELLED'],
            delivered: ['DELIVERED'],
            handover: ['PICKED_UP', 'IN_TRANSIT'],
            quitarRepartidor: ['READY'],
            confirmarPagoEfectivo: ['DELIVERED', 'READY', 'IN_TRANSIT'],
            iniciarEntrega: ['IN_TRANSIT'],
            marcarRecogido: ['COMPLETED'],
          };
          const expected = expectedStatuses[actionKey];
          const verified = verifyData?.data || verifyData;
          if (verified?.id !== orderId || !currentStatus) throw new Error('No se pudo verificar el pedido.');
          ordersSyncGateRef.current.invalidate();
          setOrders(current => current.map(order => order.id === orderId ? mergeConfirmedOrder(order, verified) : order));
          if (expected && expected.includes(currentStatus || '')) {
            if (actionKey === 'accept' || actionKey === 'reject') {
              setIncomingOrderQueue(current => withoutReviewQueueOrder(current, orderId));
            }
            uncertainOrderIdsRef.current.delete(orderId);
            await loadOrdersOnly();
            if (!isSessionCurrent()) return;
            setLastFailedAction(null);
            setAuthMessage(action.successMessage);
            triggerHaptic([30, 50, 30]);
            pushToast('success', action.label, action.successMessage);
            return;
          }
          retryVerifiedSafe = currentStatus === initialStatus;
        }
      } catch {
        // Fallo la verificación, se muestra el error original
      }

      if (!isSessionCurrent()) return;
      setError(message);
      if (!retryVerifiedSafe) {
        uncertainOrderIdsRef.current.add(orderId);
        setLastFailedAction(null);
        setOrderSyncError('No se confirmó un resultado seguro para reintentar. Consulta el estado del pedido; no se reenviará la acción automáticamente.');
      } else if (preserveFailedAction) {
        setLastFailedAction({
          kind: 'order-action',
          orderId,
          actionKey,
          label: action.label,
        });
      }
      promptedIncomingOrderIdsRef.current = promptedIncomingOrderIdsRef.current.filter((id) => id !== orderId);
      resolvedIncomingOrderIdsRef.current = resolvedIncomingOrderIdsRef.current.filter((id) => id !== orderId);
      void refreshReviewQueueAfterEvent();
      pushToast(
        'error',
        isTransientRequestError(requestError) ? 'Fallo transitorio' : `Fallo al ${action.label.toLowerCase()}`,
        isTransientRequestError(requestError)
            ? `${message} No se reenvió la operación. Consulta el estado antes de volver a intentarlo.`
            : `${message} No se reenvió la operación.`
      );
    } finally {
      orderActionFlightRef.current.release(orderId);
      autoRejectingOrderIdsRef.current = autoRejectingOrderIdsRef.current.filter((id) => id !== orderId);
      if (isSessionCurrent()) setActiveActionKey(null);
    }
  }

  async function generateAssignmentQr(orderId: string, isCurrent: () => boolean) {
    const isSessionCurrent = captureSessionGuard();
    if (!isSessionCurrent() || uncertainAssignments[orderId]) return;
    try {
      const response = await requestJson<SuccessResponse<OrderItem & { driverId?: string | null }>>({
        apiBase, token, path: `/restaurant-panel/pedidos/${encodeURIComponent(orderId)}`, retry: { attempts: 0 },
      });
      if (!isCurrent() || !isSessionCurrent()) return;
      const order = response.success && response.data;
      if (!order || order.id !== orderId || order.restaurantId !== profile?.id || order.status !== 'READY' ||
          order.fulfillmentType !== 'DELIVERY' || order.driver || order.driverId || order.supportRestaurantId) {
        pushToast('error', 'Pedido no disponible', 'Actualiza el pedido antes de generar el QR.');
        return;
      }
      setUncertainAssignments(current => ({ ...current, [orderId]: true }));
      const confirmed = await runOrderAction(orderId, 'asumirReparto', { preserveFailedAction: false });
      if (confirmed && isCurrent() && isSessionCurrent()) setUncertainAssignments(current => { const next = { ...current }; delete next[orderId]; return next; });
    } catch {
      if (isCurrent() && isSessionCurrent()) pushToast('error', 'No se pudo verificar', 'Actualiza el pedido antes de generar el QR.');
    }
  }

  async function extendPreparationTime(orderId: string, additionalMinutes: number) {
    setActiveActionKey(`${orderId}:extend-${additionalMinutes}`);
    setError('');
    setAuthMessage('');

    try {
      await requestJson<SuccessResponse<OrderItem>>({
        apiBase,
        path: `/restaurant-panel/pedidos/${orderId}/extender-tiempo`,
        token,
        options: {
          method: 'POST',
          body: JSON.stringify({ additionalMinutes }),
        },
        fallbackMessage: 'No se pudo agregar tiempo al pedido.',
      });

      await loadOrdersOnly();
      setAuthMessage(`Se agregaron ${additionalMinutes} min y el cliente verá la nueva hora estimada.`);
      pushToast('success', 'Tiempo actualizado', `+${additionalMinutes} min agregados al pedido.`);
      return true;
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo agregar tiempo al pedido.');
      setError(message);
      pushToast('error', 'No se pudo actualizar', message);
      return false;
    } finally {
      setActiveActionKey(null);
    }
  }

  async function retryLastFailedAction() {
    if (!lastFailedAction) {
      return;
    }

    if (lastFailedAction.kind === 'order-action') {
      await runOrderAction(lastFailedAction.orderId, lastFailedAction.actionKey);
      return;
    }


  }

  type SettingsSectionKey = 'perfil' | 'ubicacion' | 'entrega' | 'pagos';

  function buildSettingsPayload(section: SettingsSectionKey): Record<string, unknown> {
    const num = (v: string) => (v.trim() ? Number(v.trim()) : undefined);
    const body: Record<string, unknown> = {};

    if (section === 'perfil') {
      body.name = storeDraft.name.trim();
      body.description = storeDraft.description.trim();
      body.seoTitle = storeDraft.seoTitle.trim() || null;
      body.seoDescription = storeDraft.seoDescription.trim() || null;
      body.contactPhone = storeDraft.contactPhone.trim();
      body.email = storeDraft.email.trim();
      body.instagram = storeDraft.instagram.trim() || null;
      body.facebook = storeDraft.facebook.trim() || null;
      body.tiktok = storeDraft.tiktok.trim() || null;
      body.storeCategories = storeDraft.storeCategories;
      return body;
    }

    if (section === 'ubicacion') {
      body.address = `${storeDraft.address.trim()}${storeDraft.houseNumber.trim() ? `, No. ${storeDraft.houseNumber.trim()}` : ''}`;
      if (storeDraft.latitude.trim()) body.latitude = Number(storeDraft.latitude);
      if (storeDraft.longitude.trim()) body.longitude = Number(storeDraft.longitude);
      return body;
    }

    if (section === 'entrega') {
      const serviceFeeText = storeDraft.serviceFee.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(serviceFeeText) || Number(serviceFeeText) > 10000) {
        throw new Error('Ingresa una tarifa de servicio entre $0 y $10,000, con hasta dos decimales.');
      }
      body.serviceFee = Number(serviceFeeText);
      const minT = num(storeDraft.minDeliveryTime);
      const maxT = num(storeDraft.maxDeliveryTime);
      body.pickupOnly = storeDraft.pickupOnly ?? false;
      if (storeDraft.pickupOnly) {
        // Solo recoger en tienda excluye la entrega: se apagan reparto propio y apoyo.
        body.hasOwnDelivery = true;
        body.supportsNetworkDelivery = false;
        body.deliveryFee = null;
      } else {
        body.hasOwnDelivery = true;
        body.supportsNetworkDelivery = false;
      }
      body.deliveryPricingModel = storeDraft.hasOwnDelivery ? storeDraft.deliveryPricingModel : 'fixed';
      if (storeDraft.hasOwnDelivery) {
        const distance = storeDraft.deliveryPricingModel === 'distance';
        body.deliveryRadius = num(storeDraft.deliveryRadius) ?? 3;
        body.deliveryFee = distance ? null : (num(storeDraft.deliveryFee) ?? null);
        if (distance) {
          body.deliveryBaseRate = num(storeDraft.deliveryBaseRate) ?? 20;
          body.deliveryPerKmRate = num(storeDraft.deliveryPerKmRate) ?? 8;
          body.deliveryMinFee = num(storeDraft.deliveryMinFee) ?? 15;
          body.deliveryMaxFee = num(storeDraft.deliveryMaxFee) ?? 150;
        }
      } else {
        body.deliveryFee = null;
      }
      if (minT !== undefined) body.minDeliveryTime = minT;
      if (maxT !== undefined) body.maxDeliveryTime = maxT;
      body.promoFreeDeliveryThreshold = num(storeDraft.promoFreeDeliveryThreshold) ?? null;
      body.promoMinOrderAmount = num(storeDraft.promoMinOrderAmount) ?? null;
      body.promoMinOrderPercent = num(storeDraft.promoMinOrderPercent) ?? null;
      return body;
    }

    // pagos
    body.maxCashOrder = num(storeDraft.maxCashOrder) ?? 500;
    body.acceptsCash = storeDraft.acceptsCash;
    body.acceptsCard = storeDraft.acceptsCard;
    return body;
  }

  async function saveStoreProfile(section: SettingsSectionKey = 'perfil') {
    if (!token) {
      return;
    }

    setSavingStoreProfile(true);
    setError('');
    setAuthMessage('');

    try {
      const draftAtSave = storeDraft;
      const payloadBody = buildSettingsPayload(section);

      const payload = await requestJson<SuccessResponse<RestaurantProfile>>({
        apiBase,
        path: '/restaurant-panel/perfil',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify(payloadBody),
        },
        fallbackMessage: 'No se pudo guardar la tienda.',
        retry: {
          attempts: 1,
          backoffMs: 400,
        },
      });

      if (section === 'entrega' && Number(payload.data.serviceFee ?? 0) !== Number(payloadBody.serviceFee)) {
        throw new Error('No se pudo confirmar la tarifa de servicio. Revisa la configuración e intenta de nuevo.');
      }

      setProfile(payload.data);
      const savedDraft = {
        name: payload.data.name || '',
        description: payload.data.description || '',
        seoTitle: payload.data.seoTitle || '',
        seoDescription: payload.data.seoDescription || '',
        address: (payload.data.address || '').replace(/, No\. .*$/, ''),
        houseNumber: (() => {
          const match = (payload.data.address || '').match(/, No\. (.*)$/);
          return match ? match[1] : '';
        })(),
        latitude: typeof payload.data.latitude === 'number' ? String(payload.data.latitude) : '',
        longitude: typeof payload.data.longitude === 'number' ? String(payload.data.longitude) : '',
        contactPhone: payload.data.contactPhone || '',
        email: payload.data.email || '',
        logo: payload.data.logo || '',
        coverImage: payload.data.coverImage || '',
        hasOwnDelivery: payload.data.hasOwnDelivery,
        supportsNetworkDelivery: payload.data.supportsNetworkDelivery ?? true,
        pickupOnly: payload.data.pickupOnly ?? false,
        minDeliveryTime: String(payload.data.minDeliveryTime || ''),
        maxDeliveryTime: String(payload.data.maxDeliveryTime || ''),
        deliveryFee: typeof payload.data.deliveryFee === 'number' ? String(payload.data.deliveryFee) : '',
        serviceFee: String(payload.data.serviceFee ?? 0),
        deliveryRadius: typeof payload.data.deliveryRadius === 'number' ? String(payload.data.deliveryRadius) : '',
        deliveryPricingModel: payload.data.deliveryPricingModel === 'distance' ? 'distance' : 'fixed',
        deliveryBaseRate: payload.data.deliveryBaseRate != null ? String(payload.data.deliveryBaseRate) : '',
        deliveryPerKmRate: payload.data.deliveryPerKmRate != null ? String(payload.data.deliveryPerKmRate) : '',
        deliveryMinFee: payload.data.deliveryMinFee != null ? String(payload.data.deliveryMinFee) : '',
        deliveryMaxFee: payload.data.deliveryMaxFee != null ? String(payload.data.deliveryMaxFee) : '',
        maxCashOrder: payload.data.maxCashOrder != null ? String(payload.data.maxCashOrder) : '',
        acceptsCash: payload.data.acceptsCash !== false,
        acceptsCard: payload.data.acceptsCard === true,
        storeCategories: payload.data.storeCategories?.map((sc: any) => sc.category.id) || [],
        enableTicketPrinting: payload.data.enableTicketPrinting ?? true,
        instagram: payload.data.instagram || '',
        facebook: payload.data.facebook || '',
        tiktok: payload.data.tiktok || '',
        promoFreeDeliveryThreshold: payload.data.promoFreeDeliveryThreshold?.toString() || '',
        promoMinOrderAmount: payload.data.promoMinOrderAmount?.toString() || '',
        promoMinOrderPercent: payload.data.promoMinOrderPercent?.toString() || '',
      };
      const sectionFields: Record<SettingsSectionKey, (keyof typeof savedDraft)[]> = {
        perfil: ['name', 'description', 'seoTitle', 'seoDescription', 'contactPhone', 'email', 'instagram', 'facebook', 'tiktok', 'storeCategories'],
        ubicacion: ['address', 'houseNumber', 'latitude', 'longitude'],
        entrega: ['pickupOnly', 'hasOwnDelivery', 'supportsNetworkDelivery', 'minDeliveryTime', 'maxDeliveryTime', 'deliveryFee', 'serviceFee', 'deliveryRadius', 'deliveryPricingModel', 'deliveryBaseRate', 'deliveryPerKmRate', 'deliveryMinFee', 'deliveryMaxFee', 'promoFreeDeliveryThreshold', 'promoMinOrderAmount', 'promoMinOrderPercent'],
        pagos: ['maxCashOrder', 'acceptsCash', 'acceptsCard'],
      };
      setStoreDraft((current) => {
        const next = { ...current };
        for (const key of sectionFields[section]) {
          if (current[key] === draftAtSave[key]) {
            Object.assign(next, { [key]: savedDraft[key] });
          }
        }
        return next;
      });
      const message = 'Tu tienda se actualizo correctamente.';
      setAuthMessage(message);
      pushToast('success', 'Mi Tienda', message);
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo guardar la tienda.');
      setError(message);
      pushToast('error', 'No se pudo guardar', message);
    } finally {
      setSavingStoreProfile(false);
    }
  }

  async function saveMenuLayout(next: 'cards' | 'list') {
    if (!token || savingMenuLayout) return;
    const current = profile?.menuLayout === 'list' ? 'list' : 'cards';
    if (current === next) return;
    setProfile((previous) => previous ? { ...previous, menuLayout: next } : previous);
    setSavingMenuLayout(next);
    try {
      const payload = await requestJson<SuccessResponse<RestaurantProfile>>({
        apiBase,
        path: '/restaurant-panel/perfil',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({ menuLayout: next }),
        },
        fallbackMessage: 'No se pudo guardar la vista del menú.',
        retry: { attempts: 1, backoffMs: 400 },
      });
      setProfile((previous) => previous ? { ...previous, ...payload.data } : payload.data);
      pushToast(
        'success',
        'Vista del menú actualizada',
        next === 'list'
          ? 'Tus clientes verán los productos en lista compacta.'
          : 'Tus clientes verán los productos en tarjetas.',
      );
    } catch (requestError) {
      setProfile((previous) => previous ? { ...previous, menuLayout: current } : previous);
      const message = getRequestErrorMessage(requestError, 'No se pudo guardar la vista del menú.');
      pushToast('error', 'No se pudo guardar', message);
    } finally {
      setSavingMenuLayout(null);
    }
  }

  async function createCategory() {
    if (!token || !newCategoryName.trim()) {
      return;
    }

    setCreatingCategory(true);
    setError('');

    try {
      await requestJson<SuccessResponse<CategoryItem>>({
        apiBase,
        path: '/restaurant-panel/categorias',
        token,
        options: {
          method: 'POST',
          body: JSON.stringify({
            name: newCategoryName.trim(),
            icon: newCategoryIcon || null,
            order: categories.length,
          }),
        },
        fallbackMessage: 'No se pudo crear la categoria.',
      });

      setIsCategoryModalOpen(false);
      setNewCategoryName('');
      setNewCategoryIcon('');

      await loadDashboard();
      pushToast('success', 'Categoría creada', 'La nueva categoría ya esta disponible.');
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo crear la categoria.');
      setError(message);
      pushToast('error', 'Categoria no creada', message);
    } finally {
      setCreatingCategory(false);
    }
  }

  async function deleteCategory(categoryId: string, categoryName: string, productCount: number) {
    if (!token) {
      return;
    }

    if (productCount > 0) {
      pushToast(
        'error',
        'Categoria en uso',
        'Primero mueve o elimina los productos asociados antes de borrar esta categoria.'
      );
      return;
    }

    const confirmed = window.confirm(
      `Vas a eliminar la categoria "${categoryName}". Esta accion no se puede deshacer.`
    );

    if (!confirmed) {
      return;
    }

    const actionKey = `category:${categoryId}:delete`;
    setActiveActionKey(actionKey);
    setError('');

    try {
      await requestJson<void>({
        apiBase,
        path: `/restaurant-panel/categorias/${categoryId}`,
        token,
        options: {
          method: 'DELETE',
        },
        fallbackMessage: 'No se pudo eliminar la categoria.',
      });

      await loadDashboard();
      pushToast('success', 'Categoria eliminada', `"${categoryName}" ya no aparece en tu tienda.`);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo eliminar la categoria.');
      setError(message);
      pushToast('error', 'Categoria no eliminada', message);
    } finally {
      setActiveActionKey((current) => (current === actionKey ? null : current));
    }
  }

  function openCategoryEditor(category: CategoryItem) {
    setEditingCategory(category);
    setCategoryNameDraft(category.name);
    setError('');
  }

  async function saveCategoryName() {
    if (!token || !editingCategory || savingCategoryName) return;
    const name = categoryNameDraft.trim();
    if (!name || name === editingCategory.name) {
      setEditingCategory(null);
      return;
    }
    const actionKey = `category:${editingCategory.id}:rename`;
    setSavingCategoryName(true);
    setActiveActionKey(actionKey);
    setError('');
    try {
      await requestJson<void>({
        apiBase,
        path: `/restaurant-panel/categorias/${editingCategory.id}`,
        token,
        options: { method: 'PATCH', body: JSON.stringify({ name }) },
        fallbackMessage: 'No se pudo actualizar la categoria.',
      });
      await loadDashboard();
      setEditingCategory(null);
      pushToast('success', 'Categoría actualizada', `"${name}" ya aparece en tu menú.`);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo actualizar la categoria.');
      setError(message);
      pushToast('error', 'Categoría no actualizada', message);
    } finally {
      setActiveActionKey((current) => (current === actionKey ? null : current));
      setSavingCategoryName(false);
    }
  }

  function openProductModal(categoryId?: string) {
    setProductImageValidationError('');
    const template = lastProductConfigRef.current || undefined;
    setProductDraft(buildEmptyProductDraft(categoryId || categories[0]?.id || '', template));
    setProductConfigInherited(Boolean(template));
    setIsProductModalOpen(true);
  }

  function openEditProductModal(product: ProductItem) {
    setProductImageValidationError('');
    setProductConfigInherited(false);
    setProductDraft({
      id: product.id,
      categoryId: product.categoryId || product.category?.id || '',
      name: product.name,
      description: product.description,
      price: String(product.price),
      discountPrice: product.discountPrice ? String(product.discountPrice) : '',
      promoType: product.promoType || null,
      promoBuyQuantity: product.promoBuyQuantity ? String(product.promoBuyQuantity) : '',
      promoPayQuantity: product.promoPayQuantity ? String(product.promoPayQuantity) : '',
      sellBy: product.sellBy || 'UNIT',
      unitPrice: product.unitPrice ? String(product.unitPrice) : '',
      minWeightG: product.minWeightG ? String(product.minWeightG) : '100',
      maxWeightG: product.maxWeightG ? String(product.maxWeightG) : '5000',
      stepWeightG: product.stepWeightG ? String(product.stepWeightG) : '250',
      weightPresets: readWeightPresets(product.weightPresets, product.minWeightG || 100, product.maxWeightG || 5000),
      image: product.image || '',
      images: product.images?.length ? product.images : (product.image ? [product.image] : []),
      imagePosition: product.imagePosition || '50% 50%',
      imageZoom: product.imageZoom || 100,
      isAdultOnly: product.isAdultOnly || false,
      trackStock: product.trackStock || false,
      stock: product.stock != null ? String(product.stock) : '',
      lowStockThreshold: product.lowStockThreshold != null ? String(product.lowStockThreshold) : '5',
      optionGroups: product.optionGroups || [],
    });
    setIsProductModalOpen(true);

    if (token) {
      void requestJson<SuccessResponse<ProductItem>>({
        apiBase,
        path: `/restaurant-panel/productos/${product.id}`,
        token,
        fallbackMessage: 'No se pudieron cargar los detalles del producto.',
      }).then((response) => {
        if (response.success && response.data) {
          setProductDraft((current) => {
            if (current.id === product.id) {
              return {
                ...current,
                optionGroups: response.data.optionGroups || [],
              };
            }
            return current;
          });
        }
      }).catch((err) => {
        console.error('Error fetching full product details:', err);
      });
    }
  }

  function openDeleteProductModal(product: ProductItem) {
    setDeletingProductId(product.id);
    setDeletingProductName(product.name);
    setIsDeleteProductModalOpen(true);
  }

  function openCoverImageModal() {
    setCoverImageDraft(storeDraft.coverImage);
    setCoverImageValidationError('');
    setCoverImagePreviewError(false);
    setIsCoverImageModalOpen(true);
  }

  function openLogoModal() {
    setLogoDraft(storeDraft.logo);
    setLogoValidationError('');
    setLogoPreviewError(false);
    setIsLogoModalOpen(true);
  }

  async function handleCoverImageFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (!file.type.startsWith('image/')) {
      const message = 'Selecciona un archivo de imagen valido para la portada.';
      setError(message);
      setCoverImageValidationError(message);
      pushToast('error', 'Imagen invalida', message);
      event.target.value = '';
      return;
    }

    setProcessingCoverImage(true);
    setError('');

    try {
      const imageUrl = await convertImageFileToDataUrl(file, 1200, 675, 0.80);
      setCoverImageDraft(imageUrl);
      setCoverImageValidationError('');
      setCoverImagePreviewError(false);
      pushToast('success', 'Imagen lista', 'La portada ya esta lista para guardarse.');
    } catch (fileError) {
      const message =
        fileError instanceof Error ? fileError.message : 'No se pudo preparar la imagen seleccionada.';
      setError(message);
      setCoverImageValidationError(message);
      pushToast('error', 'No se pudo cargar', message);
    } finally {
      setProcessingCoverImage(false);
      event.target.value = '';
    }
  }

  async function saveCoverImage() {
    if (!token) {
      return;
    }

    const nextCoverImage = coverImageDraft.trim();
    const validationMessage = getImageValidationMessage(nextCoverImage, 'cover');

    if (validationMessage) {
      setCoverImageValidationError(validationMessage);
      setError(validationMessage);
      pushToast('error', 'Portada no valida', validationMessage);
      return;
    }

    setSavingCoverImage(true);
    setError('');
    setCoverImageValidationError('');

    try {
      if (nextCoverImage) {
        await ensureImageSourceCanLoad(nextCoverImage, 'cover');
      }

      const persistedCoverImage = nextCoverImage
        ? await persistUploadedImageSource({
            transport: authenticatedTransport,
          apiBase,
          token,
          source: nextCoverImage,
          kind: 'restaurant-cover',
          fallbackMessage: 'No se pudo subir la portada.',
        })
        : '';

      const payload = await requestJson<SuccessResponse<RestaurantProfile>>({
        apiBase,
        path: '/restaurant-panel/perfil',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({
            coverImage: persistedCoverImage || null,
          }),
        },
        fallbackMessage: 'No se pudo guardar la portada.',
        retry: {
          attempts: 1,
          backoffMs: 400,
        },
      });

      setProfile(payload.data);
      setStoreDraft((current) => ({
        ...current,
        coverImage: payload.data.coverImage || '',
      }));
      setIsCoverImageModalOpen(false);
      setCoverImageDraft(payload.data.coverImage || '');
      setCoverImageValidationError('');
      setCoverImagePreviewError(false);
      pushToast('success', 'Portada actualizada', 'La nueva portada ya aparece en tu tienda.');
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo guardar la portada.');
      setError(message);
      setCoverImageValidationError(message);
      setCoverImagePreviewError(Boolean(nextCoverImage));
      pushToast('error', 'Portada no actualizada', message);
    } finally {
      setSavingCoverImage(false);
    }
  }

  async function handleLogoFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (!file.type.startsWith('image/')) {
      const message = 'Selecciona un archivo de imagen valido para el logo.';
      setError(message);
      setLogoValidationError(message);
      pushToast('error', 'Imagen invalida', message);
      event.target.value = '';
      return;
    }

    setProcessingLogo(true);
    setError('');

    try {
      const imageUrl = await convertImageFileToDataUrl(file, 300, 300, 0.75);
      setLogoDraft(imageUrl);
      setLogoValidationError('');
      setLogoPreviewError(false);
      pushToast('success', 'Logo listo', 'La imagen de perfil ya esta lista para guardarse.');
    } catch (fileError) {
      const message = fileError instanceof Error ? fileError.message : 'No se pudo preparar la imagen seleccionada.';
      setError(message);
      setLogoValidationError(message);
      pushToast('error', 'No se pudo cargar', message);
    } finally {
      setProcessingLogo(false);
      event.target.value = '';
    }
  }

  async function saveLogo() {
    if (!token) {
      return;
    }

    const nextLogo = logoDraft.trim();
    const validationMessage = getImageValidationMessage(nextLogo, 'logo');

    if (validationMessage) {
      setLogoValidationError(validationMessage);
      setError(validationMessage);
      pushToast('error', 'Logo no valido', validationMessage);
      return;
    }

    setSavingLogo(true);
    setError('');
    setLogoValidationError('');

    try {
      if (nextLogo) {
        await ensureImageSourceCanLoad(nextLogo, 'logo');
      }

      const persistedLogo = nextLogo
        ? await persistUploadedImageSource({
            transport: authenticatedTransport,
          apiBase,
          token,
          source: nextLogo,
          kind: 'restaurant-logo',
          fallbackMessage: 'No se pudo subir el logo.',
        })
        : '';

      const payload = await requestJson<SuccessResponse<RestaurantProfile>>({
        apiBase,
        path: '/restaurant-panel/perfil',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({
            logo: persistedLogo || null,
          }),
        },
        fallbackMessage: 'No se pudo guardar el logo.',
        retry: {
          attempts: 1,
          backoffMs: 400,
        },
      });

      setProfile(payload.data);
      setStoreDraft((current) => ({
        ...current,
        logo: payload.data.logo || '',
      }));
      setIsLogoModalOpen(false);
      setLogoDraft(payload.data.logo || '');
      setLogoValidationError('');
      setLogoPreviewError(false);
      pushToast('success', 'Logo actualizado', 'La nueva imagen de perfil ya aparece en tu tienda.');
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo guardar el logo.');
      setError(message);
      setLogoValidationError(message);
      setLogoPreviewError(Boolean(nextLogo));
      pushToast('error', 'Logo no actualizado', message);
    } finally {
      setSavingLogo(false);
    }
  }

  async function createProduct() {
    if (!token || !productDraft.categoryId || !productDraft.name.trim()) {
      return;
    }

    const nextProductImage = productDraft.image.trim();
    const validationMessage = getImageValidationMessage(nextProductImage, 'product');

    if (validationMessage) {
      setProductImageValidationError(validationMessage);
      setError(validationMessage);
      pushToast('error', 'Imagen no valida', validationMessage);
      return;
    }

    const consistencyError = validateProductConsistency(productDraft);
    if (consistencyError) {
      pushToast('error', 'Configuración no válida', consistencyError);
      return;
    }

    setCreatingProduct(true);
    setError('');
    setProductImageValidationError('');

    try {
      if (nextProductImage) {
        await ensureImageSourceCanLoad(nextProductImage, 'product');
      }

      const persistedProductImage = nextProductImage
        ? await persistUploadedImageSource({
            transport: authenticatedTransport,
          apiBase,
          token,
          source: nextProductImage,
          kind: 'product-image',
          fallbackMessage: 'No se pudo subir la imagen del producto.',
        })
        : '';

      await requestJson<SuccessResponse<ProductItem>>({
        apiBase,
        path: '/restaurant-panel/productos',
        token,
        options: {
          method: 'POST',
          body: JSON.stringify({
            categoryId: productDraft.categoryId,
            name: productDraft.name.trim(),
            description: productDraft.description.trim(),
            price: Number(productDraft.price),
            discountPrice: productDraft.discountPrice ? Number(productDraft.discountPrice) : null,
            promoType:
              productDraft.sellBy === 'UNIT' && productDraft.promoType === 'MULTI_BUY'
                ? 'MULTI_BUY'
                : null,
            promoBuyQuantity:
              productDraft.sellBy === 'UNIT' && productDraft.promoBuyQuantity
                ? Number(productDraft.promoBuyQuantity)
                : null,
            promoPayQuantity:
              productDraft.sellBy === 'UNIT' && productDraft.promoPayQuantity
                ? Number(productDraft.promoPayQuantity)
                : null,
            sellBy: productDraft.sellBy,
            unitPrice: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.unitPrice) : null,
            minWeightG: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.minWeightG) : null,
            maxWeightG: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.maxWeightG) : null,
            stepWeightG: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.stepWeightG) : null,
            weightPresets: productDraft.sellBy === 'WEIGHT' ? (productDraft.weightPresets?.length ? productDraft.weightPresets : null) : null,
            image: persistedProductImage || null,
            images: productDraft.images.length ? productDraft.images : (persistedProductImage ? [persistedProductImage] : []),
            imagePosition: productDraft.imagePosition || null,
            imageZoom: productDraft.imageZoom || null,
            isAdultOnly: productDraft.isAdultOnly,
            isAvailable: true,
            allergens: [],
            optionGroups: productDraft.optionGroups || [],
          }),
        },
        fallbackMessage: 'No se pudo crear el producto.',
      });

      storeLastProductConfig(productDraft);
      setProductImageValidationError('');
      await loadDashboard();

      setIsProductModalOpen(false);
      setProductDraft(buildEmptyProductDraft(categories[0]?.id || ''));
      pushToast('success', 'Producto creado', 'El nuevo producto ya aparece en tu menu.');
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo crear el producto.');
      setError(message);
      pushToast('error', 'Producto no creado', message);
    } finally {
      setCreatingProduct(false);
    }
  }

  async function saveProductChanges() {
    if (!token || !productDraft.id || !productDraft.categoryId || !productDraft.name.trim()) {
      return;
    }

    const nextProductImage = productDraft.image.trim();
    const validationMessage = getImageValidationMessage(nextProductImage, 'product');

    if (validationMessage) {
      setProductImageValidationError(validationMessage);
      setError(validationMessage);
      pushToast('error', 'Imagen no valida', validationMessage);
      return;
    }

    const consistencyError = validateProductConsistency(productDraft);
    if (consistencyError) {
      pushToast('error', 'Configuración no válida', consistencyError);
      return;
    }

    setSavingProductChanges(true);
    setError('');
    setProductImageValidationError('');

    try {
      if (nextProductImage) {
        await ensureImageSourceCanLoad(nextProductImage, 'product');
      }

      const persistedProductImage = nextProductImage
        ? await persistUploadedImageSource({
            transport: authenticatedTransport,
          apiBase,
          token,
          source: nextProductImage,
          kind: 'product-image',
          fallbackMessage: 'No se pudo subir la imagen del producto.',
        })
        : '';

      await requestJson<SuccessResponse<ProductItem>>({
        apiBase,
        path: `/restaurant-panel/productos/${productDraft.id}`,
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({
            categoryId: productDraft.categoryId,
            name: productDraft.name.trim(),
            description: productDraft.description.trim(),
            price: Number(productDraft.price),
            discountPrice: productDraft.discountPrice ? Number(productDraft.discountPrice) : null,
            promoType:
              productDraft.sellBy === 'UNIT' && productDraft.promoType === 'MULTI_BUY'
                ? 'MULTI_BUY'
                : null,
            promoBuyQuantity:
              productDraft.sellBy === 'UNIT' && productDraft.promoBuyQuantity
                ? Number(productDraft.promoBuyQuantity)
                : null,
            promoPayQuantity:
              productDraft.sellBy === 'UNIT' && productDraft.promoPayQuantity
                ? Number(productDraft.promoPayQuantity)
                : null,
            sellBy: productDraft.sellBy,
            unitPrice: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.unitPrice) : null,
            minWeightG: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.minWeightG) : null,
            maxWeightG: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.maxWeightG) : null,
            stepWeightG: productDraft.sellBy === 'WEIGHT' ? Number(productDraft.stepWeightG) : null,
            weightPresets: productDraft.sellBy === 'WEIGHT' ? (productDraft.weightPresets?.length ? productDraft.weightPresets : null) : null,
            image: persistedProductImage || null,
            images: productDraft.images.length ? productDraft.images : (persistedProductImage ? [persistedProductImage] : []),
            imagePosition: productDraft.imagePosition || null,
            imageZoom: productDraft.imageZoom || null,
            isAdultOnly: productDraft.isAdultOnly,
            optionGroups: productDraft.optionGroups || [],
          }),
        },
        fallbackMessage: 'No se pudo actualizar el producto.',
      });

      storeLastProductConfig(productDraft);
      setIsProductModalOpen(false);
      setProductDraft(buildEmptyProductDraft(categories[0]?.id || ''));
      setProductImageValidationError('');
      await loadDashboard();
      pushToast('success', 'Producto actualizado', 'Los cambios del producto ya aparecen en tu menu.');
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo actualizar el producto.');
      setError(message);
      pushToast('error', 'Producto no actualizado', message);
    } finally {
      setSavingProductChanges(false);
    }
  }

  async function handleProductImageFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (!file.type.startsWith('image/')) {
      const message = 'Selecciona un archivo de imagen valido para el producto.';
      setError(message);
      setProductImageValidationError(message);
      pushToast('error', 'Imagen invalida', message);
      event.target.value = '';
      return;
    }

    setProcessingProductImage(true);
    setError('');

    try {
      const imageUrl = await convertImageFileToDataUrl(file, 500, 500, 0.78);
      setProductDraft((current) => ({
        ...current,
        image: imageUrl,
        images: current.images.length > 0 ? [imageUrl, ...current.images.slice(1)] : [imageUrl],
      }));
      setProductImageValidationError('');
      pushToast('success', 'Imagen lista', 'La imagen del producto ya esta lista para guardarse.');
    } catch (fileError) {
      const message =
        fileError instanceof Error ? fileError.message : 'No se pudo preparar la imagen seleccionada.';
      setError(message);
      setProductImageValidationError(message);
      pushToast('error', 'No se pudo cargar', message);
    } finally {
      setProcessingProductImage(false);
      event.target.value = '';
    }
  }

  async function handleProductExtraImageFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      event.target.value = '';
      return;
    }
    try {
      const imageUrl = await convertImageFileToDataUrl(file, 500, 500, 0.78);
      setProductDraft((curr) => ({
        ...curr,
        images: [...curr.images, imageUrl],
      }));
    } catch {
      event.target.value = '';
    }
  }

  async function deleteProduct() {
    if (!token || !deletingProductId) {
      return;
    }

    setDeletingProduct(true);
    setError('');

    try {
      await requestJson<SuccessResponse<{ id: string }>>({
        apiBase,
        path: `/restaurant-panel/productos/${deletingProductId}`,
        token,
        options: {
          method: 'DELETE',
        },
        fallbackMessage: 'No se pudo eliminar el producto.',
      });

      setIsDeleteProductModalOpen(false);
      setDeletingProductId(null);
      setDeletingProductName('');
      await loadDashboard();
      pushToast('success', 'Producto eliminado', 'El producto se elimino correctamente del menu.');
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo eliminar el producto.');
      setError(message);
      pushToast('error', 'Producto no eliminado', message);
    } finally {
      setDeletingProduct(false);
    }
  }

  async function toggleProductAvailability(product: ProductItem) {
    if (!token) {
      return;
    }

    const nextAvailability = !product.isAvailable;
    setActiveAvailabilityProductId(product.id);
    setError('');

    try {
      await requestJson<SuccessResponse<ProductItem>>({
        apiBase,
        path: `/restaurant-panel/productos/${product.id}/disponibilidad`,
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({
            isAvailable: nextAvailability,
          }),
        },
        fallbackMessage: 'No se pudo actualizar la disponibilidad del producto.',
      });

      setProducts((current) =>
        current.map((item) =>
          item.id === product.id
            ? {
              ...item,
              isAvailable: nextAvailability,
            }
            : item
        )
      );

      pushToast(
        'success',
        nextAvailability ? 'Producto disponible' : 'Producto agotado',
        nextAvailability
          ? `${product.name} ya se muestra en la interfaz del comensal.`
          : `${product.name} ya no se muestra en la interfaz del comensal.`
      );
    } catch (requestError) {
      const message = getRequestErrorMessage(
        requestError,
        'No se pudo actualizar la disponibilidad del producto.'
      );
      setError(message);
      pushToast('error', 'Disponibilidad no actualizada', message);
    } finally {
      setActiveAvailabilityProductId(null);
    }
  }

  async function saveOperatingHours() {
    if (!token) {
      return;
    }

    setSavingOperatingHours(true);
    setError('');

    try {
      const payload = await requestJson<SuccessResponse<OperatingHourItem[]>>({
        apiBase,
        path: '/restaurant-panel/horarios',
        token,
        options: {
          method: 'PUT',
          body: JSON.stringify(
            operatingHoursDraft.map((item) => ({
              dayOfWeek: item.dayOfWeek,
              shiftIndex: item.shiftIndex,
              openTime: item.openTime,
              closeTime: item.closeTime,
              isClosed: item.isClosed,
            }))
          ),
        },
        fallbackMessage: 'No se pudieron guardar los horarios.',
      });

      setOperatingHoursDraft(normalizeOperatingHours(payload.data));
      pushToast('success', 'Horarios actualizados', 'Tus horarios operativos ya quedaron guardados.');
      setShowSaveSuccessModal(true);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudieron guardar los horarios.');
      setError(message);
      pushToast('error', 'Horarios no guardados', message);
    } finally {
      setSavingOperatingHours(false);
    }
  }

  async function savePasswordChange() {
    if (!token) {
      return;
    }

    if (!currentPasswordDraft.trim() || !newPasswordDraft.trim() || !confirmPasswordDraft.trim()) {
      pushToast('error', 'Campos incompletos', 'Completa los tres campos para actualizar tu contraseña.');
      return;
    }

    if (newPasswordDraft.trim().length < 8) {
      pushToast('error', 'Contraseña demasiado corta', 'La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }

    if (newPasswordDraft !== confirmPasswordDraft) {
      pushToast('error', 'Confirmacion invalida', 'La nueva contraseña y su confirmacion deben coincidir.');
      return;
    }

    setSavingPassword(true);
    setError('');

    try {
      await requestJson<SuccessResponse<{ updated: boolean }>>({
        apiBase,
        path: '/restaurant-panel/password',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({
            currentPassword: currentPasswordDraft,
            newPassword: newPasswordDraft,
          }),
        },
        fallbackMessage: 'No se pudo actualizar la contraseña.',
      });

      setCurrentPasswordDraft('');
      setNewPasswordDraft('');
      setConfirmPasswordDraft('');
      pushToast('success', 'Contraseña actualizada', 'Tu acceso ya usa la nueva contraseña.');
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo actualizar la contraseña.');
      setError(message);
      pushToast('error', 'Contraseña no actualizada', message);
    } finally {
      setSavingPassword(false);
    }
  }

  async function togglePauseStatus() {
    if (!token || !profile) {
      return;
    }

    const nextIsPaused = !profile.isPaused;

    setUpdatingOperationalStatus(true);

    try {
      const payload = await requestJson<SuccessResponse<RestaurantProfile>>({
        apiBase,
        path: '/restaurant-panel/estado-operativo',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({
            isAcceptingOrders: profile.isAcceptingOrders,
            isPaused: nextIsPaused,
          }),
        },
      });

      if (payload.success) {
        setProfile(payload.data);
        setStatusToast(nextIsPaused
          ? { type: 'pause', title: '⏸ Negocio pausado', description: 'Tus clientes no podrán realizar pedidos por el momento.' }
          : { type: 'resume', title: '▶ Negocio reanudado', description: 'Ya puedes recibir pedidos nuevamente.' }
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      pushToast('error', 'Error', message);
    } finally {
      setUpdatingOperationalStatus(false);
    }
  }

  async function performStatusUpdate(isAcceptingOrders: boolean) {
    if (!token || !profile) return false;

    setUpdatingOperationalStatus(true);
    setError('');
    setAuthMessage('');

    try {
      const payload = await requestJson<SuccessResponse<RestaurantProfile>>({
        apiBase,
        path: '/restaurant-panel/estado-operativo',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({ isAcceptingOrders }),
        },
        fallbackMessage: 'No se pudo actualizar el estado operativo.',
        retry: { attempts: 1, backoffMs: 400 },
      });

      setProfile(payload.data);
      setStatusToast(isAcceptingOrders
        ? { type: 'open', title: '🚀 Negocio abierto', description: 'Los comensales pueden ver tu negocio y ya estás recibiendo pedidos.' }
        : { type: 'close', title: 'Negocio cerrado', description: 'Tu restaurante ya no recibe nuevos pedidos.' }
      );
      return true;
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo actualizar el estado operativo.');
      setError(message);
      pushToast('error', 'No se pudo actualizar', message);
      return false;
    } finally {
      setUpdatingOperationalStatus(false);
    }
  }

  async function toggleOperationalStatus() {
    if (!token || !profile) {
      return;
    }

    if (profile.status !== 'ACTIVE') {
      setIsStatusBlockedModalOpen(true);
      return;
    }

    const nextIsAcceptingOrders = !profile.isAcceptingOrders;

    if (nextIsAcceptingOrders) {
      await performStatusUpdate(true);
    } else {
      setShowCloseConfirmModal(true);
    }
  }

  async function handleExtendHours() {
    if (!token || !apiBase) return;
    setExtendingHours(true);
    try {
      const response = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, '/restaurant-panel/extender-cierre', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      const data = await response.json();
      if (data.success) {
        pushToast('success', 'Horario extendido', 'Tu restaurante permanecerá abierto 1 hora extra y luego se cerrará automáticamente.');
        setShowClosePromptModal(false);
      } else {
        pushToast('error', 'Error', 'No se pudo extender el horario. Intenta de nuevo.');
      }
    } catch (err) {
      pushToast('error', 'Error de red', 'No se pudo contactar al servidor.');
    } finally {
      setExtendingHours(false);
    }
  }

  // Ocultarlos no modifica ni cancela registros del servidor.
  const operationalOrders = useMemo(() => orders.filter((order) => !isRetiredLocalTestOrder(order)), [orders]);
  const todayKey = mexicoDayKey(new Date());
  const periodStartKey = useMemo(() => {
    if (ordersPeriod === 'today') return todayKey;
    if (ordersPeriod === 'month') return `${todayKey.slice(0, 7)}-01`;
    const anchor = new Date(`${todayKey}T12:00:00Z`);
    anchor.setUTCDate(anchor.getUTCDate() - ((anchor.getUTCDay() + 6) % 7));
    return anchor.toISOString().slice(0, 10);
  }, [ordersPeriod, todayKey]);
  // Los pedidos en curso se muestran siempre; el periodo solo filtra historial.
  const periodOrders = useMemo(
    () => operationalOrders.filter((order) => isOrderInPeriod(order, periodStartKey, todayKey)),
    [operationalOrders, periodStartKey, todayKey]
  );
  const hasCarriedOverActiveOrders = useMemo(
    () => periodOrders.some(
      (order) => isActiveOrderStatus(order.status) && mexicoDayKey(order.createdAt) < periodStartKey
    ),
    [periodOrders, periodStartKey]
  );
  const quickFilterStatuses = ordersQuickFilter === 'ALL' ? null : orderQuickFilterStatuses[ordersQuickFilter];
  const completedStatuses: readonly string[] = completedOrderStatuses;
  const statusOrders =
    selectedStatus === 'ACTIVE'
      ? periodOrders.filter(
          (order) =>
            !completedStatuses.includes(order.status) &&
            !['CANCELLED', 'REJECTED'].includes(order.status) &&
            (!quickFilterStatuses || quickFilterStatuses.includes(order.status))
        )
      : selectedStatus === 'DELIVERED'
        ? periodOrders.filter((order) => !order.id.startsWith('mock-order-') && completedStatuses.includes(order.status))
        : periodOrders.filter((order) => !order.id.startsWith('mock-order-') && order.status === selectedStatus);
  const orderSearchTerm = ordersSearch.trim().toLocaleLowerCase();
  const visibleOrders = statusOrders.filter((order) => {
    const customerName = `${order.customer?.user?.name || ''} ${order.customer?.user?.lastName || ''}`;
    const matchesSearch = !orderSearchTerm || [order.orderReference, String((order as any).dailyCounter || ''), customerName, ...(order.items || []).map((item) => item.product?.name || '')].some((value) => value?.toLocaleLowerCase().includes(orderSearchTerm));
    return matchesSearch && (ordersFulfillment === 'ALL' || order.fulfillmentType === ordersFulfillment);
  });
  const socketStatusLabel = socketStatusCopy[socketStatus];
  const isRestaurantSession = Boolean(sessionUser && sessionUser.role === 'RESTAURANT');
  const restaurantName = WINGSLAB_BUSINESS.name;
  const activeOrders = useMemo(
    () => operationalOrders.filter((order) => isActiveOrderStatus(order.status)),
    [operationalOrders]
  );

  const handlePrintTicket = useCallback(async (order: any) => {
    if (!order) return;
    const jobId = ++printJobSequenceRef.current;
    const orderLabel = order.dailyCounter
      ? `#${String(order.dailyCounter).padStart(2, '0')}`
      : order.orderReference || 'pedido';
    printingTicketsRef.current += 1;
    setIsPrintingTicket(true);
    setPrintStatus({
      id: jobId,
      tone: 'printing',
      title: 'Preparando impresión…',
      message: `Comanda ${orderLabel}`,
    });

    return printQueueRef.current.enqueue(async () => {
      let directBluetooth = false;
      try {
        const paperWidth = (() => {
          try {
            return window.localStorage.getItem('sadel.restaurant.paperWidth') === '58' ? '58mm' as const : '80mm' as const;
          } catch {
            return '80mm' as const;
          }
        })();
        const store = {
          name: profile?.name || restaurantName,
          address: profile?.address || null,
          phone: profile?.contactPhone || null,
        };
        const printableOrder = { ...order, notes: parseStoreNotes(order.notes) };
        let mode = parsePrintDocuments(null);
        try { mode = parsePrintDocuments(window.localStorage.getItem(PRINT_DOCUMENTS_KEY)); } catch { /* Default to kitchen. */ }
        const documents = selectedPrintDocuments(mode);
        const html = documents.map(document => generateTicketHtml(printableOrder, store.name, order.dailyCounter, { paperWidth, store, document }))
          .join('<div style="break-after:page;page-break-after:always"></div>');
        let printerAddress = '';
        try { printerAddress = window.localStorage.getItem(THERMAL_PRINTER_KEY) || ''; } catch { /* Use system printing. */ }
        if (printerAddress && isNativePlatform()) {
          directBluetooth = true;
          setPrintStatus({
            id: jobId,
            tone: 'printing',
            title: 'Imprimiendo comanda…',
            message: `Enviando ${orderLabel} a la impresora Bluetooth`,
          });
          // No cambiar de vía ni reintentar tras un fallo: pudo imprimirse parcialmente.
          const text = documents.map(document => buildThermalTicket(printableOrder, store, order.dailyCounter, { paperWidth, document })).join('');
          await printThermalText(printerAddress, text);
        } else {
          setPrintStatus({
            id: jobId,
            tone: 'printing',
            title: isNativePlatform() ? 'Abriendo impresión del sistema…' : 'Abriendo diálogo de impresión…',
            message: `Comanda ${orderLabel}`,
          });
          await printHtmlString(html, `Comanda_${order.orderReference || 'Pedido'}`);
        }
        lastFailedPrintOrderRef.current = null;
        setPrintStatus({
          id: jobId,
          tone: 'success',
          title: directBluetooth ? 'Comanda enviada a impresora' : 'Impresión enviada',
          message: directBluetooth ? `Pedido ${orderLabel} enviado a la impresora Bluetooth.` : `Pedido ${orderLabel} enviado al sistema de impresión.`,
        });
        window.setTimeout(() => {
          setPrintStatus(current => current?.id === jobId ? null : current);
        }, 3500);
      } catch (error) {
        console.error('Error al imprimir ticket:', error);
        lastFailedPrintOrderRef.current = order;
        const message = directBluetooth
          ? 'El pedido sigue aceptado. Revisa la impresora y si la comanda salió completa o parcial antes de reintentar.'
          : error instanceof NativePrintError
            ? 'No se pudo abrir la impresión de Android. Configura una impresora o impresora Bluetooth en Ajustes.'
            : 'No se pudo abrir la impresión. Verifica la impresora o el servicio de impresión del dispositivo.';
        setPrintStatus({
          id: jobId,
          tone: 'error',
          title: 'No se pudo imprimir la comanda',
          message: `Pedido ${orderLabel}. ${message}`,
        });
      } finally {
        printingTicketsRef.current -= 1;
        if (printingTicketsRef.current === 0) setIsPrintingTicket(false);
      }
    });
  }, [profile?.name, profile?.address, profile?.contactPhone, restaurantName]);

  const menuLayout: 'cards' | 'list' = profile?.menuLayout === 'list' ? 'list' : 'cards';

  const storeCategories = useMemo(() => {
    return categories.map((category) => ({
      ...category,
      products: products.filter((product) => product.categoryId === category.id),
    }));
  }, [categories, products]);
  const menuPreviewPromotions = useMemo(
    () => storeCategories.flatMap((category) => category.products)
      .filter((product) => (product.discountPrice != null && product.discountPrice > 0) || product.promoType === 'MULTI_BUY')
      .slice(0, 6),
    [storeCategories],
  );

  function moveCategoryInDraft(index: number, direction: -1 | 1) {
    setCategoryOrderDraft((current) => {
      if (!current || index + direction < 0 || index + direction >= current.length) return current;
      const next = [...current];
      [next[index], next[index + direction]] = [next[index + direction], next[index]];
      return next;
    });
  }

  async function saveCategoryOrder() {
    if (!token || !categoryOrderDraft || savingCategoryOrder) return;
    setSavingCategoryOrder(true);
    try {
      await requestJson<SuccessResponse<unknown>>({
        apiBase,
        path: '/restaurant-panel/categorias/reordenar',
        token,
        options: { method: 'POST', body: JSON.stringify({ categoryIds: categoryOrderDraft.map((category) => category.id) }) },
        fallbackMessage: 'No se pudo guardar el orden de las categorías.',
      });
      setCategories(categoryOrderDraft.map((category, order) => ({ ...category, order })));
      setCategoryOrderDraft(null);
      pushToast('success', 'Orden actualizado', 'El menú mostrará las categorías en el nuevo orden.');
    } catch (requestError) {
      pushToast('error', 'No se pudo guardar', getRequestErrorMessage(requestError, 'Intenta de nuevo.'));
    } finally {
      setSavingCategoryOrder(false);
    }
  }

  const canSubmitProduct = Boolean(
    productDraft.categoryId &&
      productDraft.name.trim() &&
      productDraft.description.trim() &&
      productDraft.price.trim() &&
      !getImageValidationMessage(productDraft.image.trim(), 'product'),
  );

  function storeLastProductConfig(draft: ProductDraft) {
    lastProductConfigRef.current = {
      sellBy: draft.sellBy,
      unitPrice: draft.unitPrice,
      minWeightG: draft.minWeightG,
      maxWeightG: draft.maxWeightG,
      stepWeightG: draft.stepWeightG,
      weightPresets: draft.weightPresets,
      imagePosition: draft.imagePosition || '50% 50%',
      imageZoom: draft.imageZoom || 100,
      isAdultOnly: draft.isAdultOnly,
      optionGroups: draft.optionGroups ? cloneOptionGroups(draft.optionGroups) : [],
    };
  }

  function resetInheritedProductConfig() {
    lastProductConfigRef.current = null;
    setProductConfigInherited(false);
    setProductDraft((current) => ({
      ...current,
      sellBy: 'UNIT',
      unitPrice: '',
      minWeightG: '100',
      maxWeightG: '5000',
      stepWeightG: '250',
      weightPresets: [...DEFAULT_WEIGHT_PRESETS],
      imagePosition: '50% 50%',
      imageZoom: 100,
      isAdultOnly: false,
      optionGroups: [],
    }));
  }

  function submitProductNow() {
    if (!canSubmitProduct || creatingProduct || savingProductChanges || processingProductImage) {
      return;
    }
    void (productDraft.id ? saveProductChanges() : createProduct());
  }

  useEffect(() => {
    if (isProductModalOpen) {
      productModalScrollRef.current?.scrollTo({ top: 0 });
      productNameInputRef.current?.focus();
    }
  }, [isProductModalOpen]);

  const importDelimiter: CsvDelimiter = importText ? guessCsvDelimiter(importText) : ',';
  const importRawRows = useMemo(() => parseCsvRows(importText, importDelimiter), [importText, importDelimiter]);
  const importHeaderRow = importHasHeader ? (importRawRows[0] || []) : [];
  const importDataRows = useMemo(
    () => (importHasHeader ? importRawRows.slice(1) : importRawRows),
    [importHasHeader, importRawRows],
  );
  const importColumnCount = useMemo(
    () => importRawRows.reduce((max, row) => Math.max(max, row.length), 0),
    [importRawRows],
  );
  const importCategoryIdByName = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((category) => {
      const key = category.name.trim().toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, category.id);
      }
    });
    return map;
  }, [categories]);

  useEffect(() => {
    if (!isImportModalOpen || !importText.trim()) {
      return;
    }
    const rows = parseCsvRows(importText, guessCsvDelimiter(importText));
    if (rows.length === 0) {
      return;
    }
    const hasHeader = detectCsvHeaderRow(rows[0]);
    setImportHasHeader(hasHeader);
    setImportColumnMap(autoMapImportColumns(hasHeader ? rows[0] : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importText, isImportModalOpen]);

  type ImportPreviewRow = {
    rowIndex: number;
    name: string;
    price: number | null;
    discountPrice: number | null;
    description: string;
    sellBy: 'UNIT' | 'WEIGHT';
    image: string;
    optionGroups: ImportedOptionGroup[];
    categoryTargetId: string;
    willCreateCategory: boolean;
    categoryLabel: string;
    errors: string[];
    isValid: boolean;
  };

  const importPreview = useMemo<ImportPreviewRow[]>(() => {
    return importDataRows.map((row, rowIndex) => {
      const cell = (field: ImportFieldKey): string => {
        const index = importColumnMap[field];
        return index !== undefined ? (row[index] ?? '').trim() : '';
      };

      const errors: string[] = [];
      const name = cell('name');
      const price = parseImportPrice(cell('price'), importDelimiter);
      const hasDescriptionColumn = importColumnMap.description !== undefined;
      const rawDescription = cell('description');
      const description = rawDescription || name;
      const categoryName = cell('category');
      const discountPrice = parseImportPrice(cell('discountPrice'), importDelimiter);
      const sellBy = resolveSellBy(cell('sellBy'));
      const image = cell('image');
      const modifiers = parseImportModifiers(cell('modifiers'));
      errors.push(...modifiers.errors);
      if (importHasHeader && row.length > importHeaderRow.length) {
        errors.push('Hay columnas adicionales: usa tabulaciones o encierra entre comillas las celdas que contienen el separador');
      }
      if (!importHasHeader && row.length > 7 && importColumnMap.modifiers === undefined) {
        errors.push('Hay columnas adicionales; usa encabezados o asigna la columna de modificadores');
      }
      if (!isRecognizedSellBy(cell('sellBy'))) errors.push('Tipo de venta desconocido: usa pieza o kg');

      if (!name.trim()) {
        errors.push('Falta el nombre');
      } else if (name.trim().length < 2) {
        errors.push('Nombre muy corto');
      }
      if (price === null) {
        errors.push('Precio inválido o vacío');
      } else if (price <= 0) {
        errors.push('El precio debe ser mayor a 0');
      }
      // La descripción es opcional: solo se valida su longitud cuando el usuario
      // suministró explícitamente una columna de descripción y un valor no vacío.
      if ((hasDescriptionColumn && rawDescription && rawDescription.trim().length < 5) || (!rawDescription && description.trim().length < 5)) {
        errors.push('Descripción muy corta');
      }
      if (cell('discountPrice') && (discountPrice === null || discountPrice <= 0 || (price !== null && discountPrice >= price))) {
        errors.push('El precio especial debe ser mayor a 0 y menor al precio normal');
      }
      if (image && !isValidHttpUrl(image)) {
        errors.push('URL de imagen inválida');
      }

      let categoryTargetId = '';
      let willCreateCategory = false;
      let categoryLabel = '';
      if (categoryName) {
        if (categoryName.trim().length < 2) errors.push('Nombre de categoría muy corto');
        const existingId = importCategoryIdByName.get(categoryName.trim().toLowerCase());
        if (existingId) {
          categoryTargetId = existingId;
          categoryLabel = categoryName.trim();
        } else if (importCreateMissingCategories) {
          willCreateCategory = true;
          categoryLabel = categoryName.trim();
        } else {
          errors.push(`Categoría no existe: ${categoryName.trim()}`);
          categoryLabel = categoryName.trim();
        }
      } else if (importDefaultCategoryId) {
        categoryTargetId = importDefaultCategoryId;
        categoryLabel = 'Predeterminada';
      } else {
        errors.push('Selecciona una categoría por defecto o añade la columna Categoría');
        categoryLabel = '';
      }

      return {
        rowIndex,
        name: name.trim(),
        price,
        discountPrice,
        description: description.trim(),
        sellBy,
        image,
        optionGroups: modifiers.groups,
        categoryTargetId,
        willCreateCategory,
        categoryLabel,
        errors,
        // Una fila es válida cuando no tiene errores y la categoría está
        // resuelta: ya sea una existente (categoryTargetId) o una nueva que se
        // creará automáticamente (willCreateCategory). Sin este caso, las filas
        // con categorías nuevas quedaban siempre como "con errores".
        isValid: errors.length === 0 && (Boolean(categoryTargetId) || willCreateCategory),
      };
    });
  }, [importDataRows, importColumnMap, importDelimiter, importCreateMissingCategories, importDefaultCategoryId, importCategoryIdByName, importHasHeader, importHeaderRow.length]);

  const importValidCount = importPreview.filter((row) => row.isValid).length;
  const importErrorCount = importPreview.length - importValidCount;

  function openImportModal() {
    setImportText('');
    setImportHasHeader(false);
    setImportColumnMap({
      name: 0,
      price: 1,
      category: 2,
      sellBy: 3,
      description: 4,
      discountPrice: 5,
      image: 6,
      modifiers: undefined,
    });
    setImportDefaultCategoryId(categories[0]?.id || '');
    setImportCreateMissingCategories(true);
    setImportResult(null);
    setIsImportModalOpen(true);
  }

  async function handleImportSubmit() {
    if (!token || importingProducts) {
      return;
    }

    const rowsToImport = importPreview.filter((row) => row.isValid);
    if (rowsToImport.length === 0) {
      return;
    }
    if (rowsToImport.length > 200) {
      pushToast('error', 'Lista demasiado grande', 'Importa hasta 200 productos a la vez.');
      return;
    }

    setImportingProducts(true);
    setError('');

    try {
      const missingCategoryNames = [...new Map(
        rowsToImport.filter((row) => row.willCreateCategory && row.categoryLabel).map((row) => [row.categoryLabel.toLowerCase(), row.categoryLabel]),
      ).values()];

      const createdCategoryIds = new Map<string, string>();
      for (const name of missingCategoryNames) {
        const response = await requestJson<SuccessResponse<CategoryItem>>({
          apiBase,
          path: '/restaurant-panel/categorias',
          token,
          options: {
            method: 'POST',
            body: JSON.stringify({ name, description: null, order: categories.length }),
          },
          fallbackMessage: `No se pudo crear la categoría "${name}".`,
        });
        if (response.success && response.data?.id) {
          createdCategoryIds.set(name.toLowerCase(), response.data.id);
        }
      }

      const productsPayload = rowsToImport.map((row) => {
        const categoryId = row.willCreateCategory
          ? createdCategoryIds.get(row.categoryLabel.toLowerCase()) || ''
          : row.categoryTargetId;
        return {
          categoryId,
          name: row.name.slice(0, 200),
          description: row.description.slice(0, 500),
          price: row.price as number,
          discountPrice: row.discountPrice,
          sellBy: row.sellBy,
          unitPrice: row.sellBy === 'WEIGHT' ? (row.price as number) : null,
          minWeightG: row.sellBy === 'WEIGHT' ? 100 : null,
          maxWeightG: row.sellBy === 'WEIGHT' ? 5000 : null,
          stepWeightG: row.sellBy === 'WEIGHT' ? 250 : null,
          weightPresets: row.sellBy === 'WEIGHT' ? [...DEFAULT_WEIGHT_PRESETS] : null,
          image: row.image || null,
          optionGroups: row.optionGroups,
          imagePosition: null,
          imageZoom: null,
          isAvailable: true,
          isAdultOnly: false,
          allergens: [],
        };
      });

      const response = await requestJson<SuccessResponse<{
        created: number;
        skipped: number;
        products: ProductItem[];
        errors: { index: number; name: string; message: string }[];
      }>>({
        apiBase,
        path: '/restaurant-panel/productos/batch',
        token,
        options: {
          method: 'POST',
          body: JSON.stringify({ products: productsPayload }),
        },
        fallbackMessage: 'No se pudo importar la lista de productos.',
      });

      if (response.success && response.data) {
        setImportResult(response.data);
        if (response.data.created > 0) {
          await loadDashboard();
          pushToast('success', 'Menú importado', `${response.data.created} producto${response.data.created === 1 ? '' : 's'} importado${response.data.created === 1 ? '' : 's'}.`);
        }
        if (response.data.skipped > 0) {
          pushToast('info', 'Importación parcial', `${response.data.skipped} fila${response.data.skipped === 1 ? '' : 's'} con errores. Revisa el detalle.`);
        }
      }
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo importar la lista de productos.');
      setError(message);
      pushToast('error', 'Importación fallida', message);
    } finally {
      setImportingProducts(false);
    }
  }

  const filteredStoreCategories = useMemo(() => {
    const query = storeSearchQuery.trim().toLowerCase();
    if (!query) {
      return storeCategories;
    }
    return storeCategories
      .map((category) => ({
        ...category,
        products: category.products.filter(
          (product) =>
            product.name.toLowerCase().includes(query) ||
            (product.description || '').toLowerCase().includes(query),
        ),
      }))
      .filter((category) => category.products.length > 0);
  }, [storeCategories, storeSearchQuery]);

  const selectedProductCount = selectedProductIds.size;

  function toggleProductSelection(productId: string) {
    setSelectedProductIds((current) => {
      const next = new Set(current);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  }

  function exitSelectionMode() {
    setIsSelectionMode(false);
    setSelectedProductIds(new Set());
  }

  function enterSelectionMode() {
    setSelectedProductIds(new Set());
    setIsSelectionMode(true);
  }

  async function handleBulkAvailability(isAvailable: boolean) {
    if (!token || selectedProductIds.size === 0 || bulkActionLoading) {
      return;
    }
    setBulkActionLoading(true);
    try {
      await requestJson<SuccessResponse<{ updated: number }>>({
        apiBase,
        path: '/restaurant-panel/productos/bulk/disponibilidad',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({ ids: [...selectedProductIds], isAvailable }),
        },
        fallbackMessage: 'No se pudo actualizar la disponibilidad.',
      });
      await loadDashboard();
      pushToast('success', isAvailable ? 'Productos disponibles' : 'Productos agotados', `${selectedProductIds.size} producto${selectedProductIds.size === 1 ? '' : 's'} actualizado${selectedProductIds.size === 1 ? '' : 's'}.`);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo actualizar la disponibilidad.');
      setError(message);
      pushToast('error', 'Error', message);
    } finally {
      setBulkActionLoading(false);
    }
  }

  async function handleBulkMoveCategory(categoryId: string) {
    if (!categoryId || !token || selectedProductIds.size === 0 || bulkActionLoading) {
      return;
    }
    setBulkActionLoading(true);
    try {
      await requestJson<SuccessResponse<{ updated: number }>>({
        apiBase,
        path: '/restaurant-panel/productos/bulk/categoria',
        token,
        options: {
          method: 'PATCH',
          body: JSON.stringify({ ids: [...selectedProductIds], categoryId }),
        },
        fallbackMessage: 'No se pudo mover los productos.',
      });
      await loadDashboard();
      setBulkCategoryTargetId('');
      pushToast('success', 'Productos movidos', `${selectedProductIds.size} producto${selectedProductIds.size === 1 ? '' : 's'} movido${selectedProductIds.size === 1 ? '' : 's'}.`);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo mover los productos.');
      setError(message);
      pushToast('error', 'Error', message);
    } finally {
      setBulkActionLoading(false);
    }
  }

  async function handleBulkDelete() {
    if (!token || selectedProductIds.size === 0 || bulkActionLoading) {
      return;
    }
    setBulkActionLoading(true);
    try {
      await requestJson<SuccessResponse<{ deleted: number }>>({
        apiBase,
        path: '/restaurant-panel/productos/bulk',
        token,
        options: {
          method: 'DELETE',
          body: JSON.stringify({ ids: [...selectedProductIds] }),
        },
        fallbackMessage: 'No se pudo eliminar los productos.',
      });
      setIsBulkDeleteModalOpen(false);
      const deletedCount = selectedProductIds.size;
      await loadDashboard();
      exitSelectionMode();
      pushToast('success', 'Productos eliminados', `${deletedCount} producto${deletedCount === 1 ? '' : 's'} eliminado${deletedCount === 1 ? '' : 's'}.`);
    } catch (requestError) {
      const message = getRequestErrorMessage(requestError, 'No se pudo eliminar los productos.');
      setError(message);
      pushToast('error', 'Error', message);
    } finally {
      setBulkActionLoading(false);
    }
  }

  const isBusinessOpen = profile?.isAcceptingOrders ?? false;
  const isBusinessPaused = profile?.isPaused ?? false;
  const isWithinHours = isCurrentlyWithinOperatingHours(profile?.operatingHours);
  const operationalStatusLabel = profileLoadState === 'loading'
    ? 'Consultando estado…'
    : profileLoadState === 'error'
      ? 'No se pudo consultar el estado'
      : profileLoadState === 'ready' && profile
        ? getRestaurantOperationalStatusLabel(profile.status, profile.isAcceptingOrders, profile.isPaused, isWithinHours)
        : 'Estado no disponible';
  const navigationItems: Array<{ key: RestaurantPortalSection; label: string }> = [
    { key: 'dashboard', label: 'Dashboard' },
    { key: 'orders', label: 'Órdenes' },
    { key: 'store', label: 'Menú WingsLab' },
    { key: 'campaigns', label: 'Campañas' },
    { key: 'menu-content', label: 'Promocionales' },
    { key: 'customers', label: 'Clientes' },
    { key: 'loyalty', label: 'Fidelidad' },
    { key: 'inperson', label: 'Ventas en local' },
    { key: 'drivers', label: 'Repartidores' },
    { key: 'support', label: 'Reportes de clientes' },
    { key: 'settings', label: 'Configuración' },
  ];

  if (checkingAuth) {
    return <SaDelLoader fullScreen />;
  }








  return (
    <main className="wl-admin min-h-[100dvh] text-neutral-900">
      <PushEnableBanner
        visible={Boolean(token) && (!isNativePlatform() || wingslabExternalServicesEnabled())}
        onEnable={() => subscribeToPush(token || '')}
      />

      {printStatus && (
        <div
          role={printStatus.tone === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-[95] flex w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-2xl border px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,0.22)] backdrop-blur-xl ${
            printStatus.tone === 'error'
              ? 'border-rose-200/80 bg-rose-50/95 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/95 dark:text-rose-50'
              : printStatus.tone === 'success'
                ? 'border-emerald-200/80 bg-emerald-50/95 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/95 dark:text-emerald-50'
                : 'border-sky-200/80 bg-white/95 text-neutral-950 dark:border-sky-900/60 dark:bg-neutral-900/95 dark:text-white'
          }`}
        >
          <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl ${
            printStatus.tone === 'error'
              ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200'
              : printStatus.tone === 'success'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200'
                : 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-200'
          }`} aria-hidden="true">
            {printStatus.tone === 'error'
              ? <AlertTriangle className="h-4 w-4" />
              : printStatus.tone === 'success'
                ? <Check className="h-4 w-4" strokeWidth={2.8} />
                : <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold leading-5">{printStatus.title}</p>
            <p className="mt-0.5 text-xs leading-4 opacity-80">{printStatus.message}</p>
            {printStatus.tone === 'error' && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const failedOrder = lastFailedPrintOrderRef.current;
                    if (failedOrder) void handlePrintTicket(failedOrder);
                  }}
                  className="min-h-9 rounded-xl bg-neutral-950 px-3 text-xs font-bold text-white transition hover:bg-neutral-800 active:scale-95 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                >
                  Reintentar impresión
                </button>
                <button
                  type="button"
                  onClick={() => setPrintStatus(null)}
                  className="min-h-9 rounded-xl border border-black/10 bg-white/70 px-3 text-xs font-bold text-neutral-700 transition hover:bg-white active:scale-95 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
                >
                  Descartar
                </button>
              </div>
            )}
          </div>
          {printStatus.tone === 'error' && (
            <button
              type="button"
              onClick={() => setPrintStatus(null)}
              aria-label="Cerrar aviso de impresión"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-current/70 transition hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}

      {/* Pull to refresh indicator */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={`pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center pt-[max(0.5rem,env(safe-area-inset-top))] transition-[opacity,transform] motion-reduce:transition-none ${pullDistance > 0 || isRefreshing ? 'opacity-100' : 'opacity-0'}`}
        style={{ transform: `translateY(${Math.max(0, pullDistance - 40)}px)` }}
      >
        <div className="flex items-center gap-2 rounded-full border border-black/5 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 shadow-lg">
          <RefreshCw aria-hidden="true" className={`h-4 w-4 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          <span>{isRefreshing ? 'Actualizando pedidos…' : pullDistance >= 44 ? 'Suelta para actualizar' : 'Desliza para actualizar'}</span>
        </div>
      </div>


      {activeIncomingOrder ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-sm sm:px-4 sm:pb-4 sm:pt-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="incoming-order-title"
        >
          <div className="wl-incoming-modal flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_32px_110px_rgba(15,15,15,0.35)] sm:max-h-[min(calc(100dvh-2rem),850px)] sm:max-w-2xl sm:rounded-[28px]">
            {isOrderAlertSoundEnabled && orderAlertAudioState === 'needs-gesture' && (
              <button type="button" className="min-h-11 shrink-0 bg-amber-50 px-4 text-sm font-semibold text-amber-900" onClick={async () => {
                if (await warmOrderAlertAudio()) {
                  await playIncomingOrderAlert(false, () => ordersRef.current.some(order => order.id === activeIncomingOrder.id && order.status === 'PENDING'));
                }
              }}>Toca para activar el sonido de pedidos</button>
            )}
            {/* HEADER */}
            <div className="shrink-0 border-b border-neutral-200 bg-white px-4 py-3 sm:px-6">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className="absolute inline-flex h-full w-full motion-safe:animate-ping rounded-full bg-red-400 opacity-75"></span>
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-600"></span>
                    </span>
                    <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-red-700">
                      {activeIncomingOrder.scheduledDeliveryAt ? 'Pedido programado' : 'Nuevo pedido'}
                    </p>
                    {activeIncomingOrder.scheduledDeliveryAt && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                        Hora solicitada: {new Date(activeIncomingOrder.scheduledDeliveryAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  <h2
                    id="incoming-order-title"
                    className="text-lg font-black leading-tight tracking-tight text-neutral-950"
                  >
                    {activeIncomingOrder.dailyCounter ? `#${String(activeIncomingOrder.dailyCounter).padStart(2, '0')}` : 'Número no disponible'}
                  </h2>
                  </div>
                  {waitingIncomingOrders.length > 0 && (
                    <p className="mt-1 inline-flex rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-700">
                      {waitingIncomingOrders.length} pedido{waitingIncomingOrders.length > 1 ? 's' : ''} en espera
                    </p>
                  )}
                </div>

                {/* TIMER PILL (timer aislado para no re-renderizar la página) */}
                {reviewClock?.id === activeIncomingOrder.id && <IncomingOrderCountdown
                  key={activeIncomingOrder.id}
                  createdAt={reviewClock.startedAt}
                  windowMs={300_000}
                />}
              </div>
            </div>

            {/* CONTENT */}
            {isSelectingPrepTime ? (
              <>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-neutral-50/70 px-4 py-4 sm:px-6 sm:py-5">
                <div className="mx-auto w-full max-w-md space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700">
                      <Clock aria-hidden="true" className="h-5 w-5" />
                    </div>
                    <div>
                    <h3 className="text-lg font-extrabold leading-tight tracking-tight text-neutral-950">{profile?.businessType === 'RESTAURANT' ? 'Tiempo de preparación' : (isScheduledMode ? 'Programar entrega' : 'Tiempo estimado')}</h3>
                    <p className="mt-1 text-sm leading-5 text-neutral-600">
                      {profile?.businessType === 'RESTAURANT'
                        ? 'Selecciona cuánto tiempo tomará preparar este pedido. El cliente y el repartidor recibirán esta estimación.'
                        : isScheduledMode
                          ? 'Elige la fecha y hora en que el pedido estará listo para entrega.'
                          : 'Selecciona cuánto tiempo tomará alistar este pedido. El cliente recibirá esta estimación.'}
                    </p>
                    </div>
                  </div>

                  {profile?.businessType !== 'RESTAURANT' && (
                    <div className="flex rounded-2xl border border-sky-200/50 bg-sky-50/50 p-1">
                      <button
                        type="button"
                        onClick={() => setIsScheduledMode(false)}
                        className={`flex-1 rounded-xl py-2.5 text-xs font-bold transition ${!isScheduledMode ? 'bg-white text-sky-700 shadow-sm' : 'text-sky-600 hover:text-sky-800'}`}
                      >
                        ⏱ Ahora
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsScheduledMode(true)}
                        className={`flex-1 rounded-xl py-2.5 text-xs font-bold transition ${isScheduledMode ? 'bg-white text-sky-700 shadow-sm' : 'text-sky-600 hover:text-sky-800'}`}
                      >
                        📅 Programar entrega
                      </button>
                    </div>
                  )}

                  {isScheduledMode ? (
                    <div className="space-y-5 pt-2">
                      <div className="text-left">
                        <span className="text-xs font-bold uppercase tracking-wider text-neutral-600">Fecha de entrega</span>
                        <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
                          {buildScheduleDayOptions().map((option) => {
                            const selected = scheduledDeliveryDate === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                onClick={() => setScheduledDeliveryDate(option.value)}
                                className={`flex flex-col items-center justify-center rounded-2xl border-2 px-1 py-3 text-center transition ${
                                  selected
                                    ? 'border-sky-600 bg-sky-50 text-sky-700 shadow-sm'
                                    : 'border-neutral-100 bg-white text-neutral-700 hover:border-sky-300 hover:bg-sky-50/50'
                                }`}
                              >
                                <span className="text-sm font-black">{option.label}</span>
                                {!option.isToday && (
                                  <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider opacity-60 mt-0.5">
                                    {new Date(`${option.value}T00:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="text-left">
                        <span className="text-xs font-bold uppercase tracking-wider text-neutral-600">Hora de entrega</span>
                        <div className="mt-2 flex items-center gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="off"
                            enterKeyHint="done"
                            placeholder="06:30"
                            maxLength={5}
                            value={scheduledDeliveryTime}
                            onChange={(e) => setScheduledDeliveryTime(formatScheduleTimeMask(scheduledDeliveryTime, e.target.value))}
                            className="w-full rounded-2xl border border-sky-200/60 bg-white px-5 py-3.5 text-center text-lg font-bold tracking-[0.15em] text-neutral-900 outline-none transition focus:border-sky-400 focus:ring-4 focus:ring-sky-500/20"
                          />
                          <div className="flex shrink-0 rounded-2xl border border-sky-200/60 bg-sky-50/40 p-1">
                            {(['AM', 'PM'] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setScheduledMeridiem(m)}
                                className={`rounded-xl px-3 py-2.5 text-sm font-black transition sm:px-4 ${scheduledMeridiem === m ? 'bg-sky-600 text-white shadow-md' : 'text-sky-600 hover:text-sky-800'}`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                      {(() => {
                        const scheduled = buildScheduledDeliveryDate(scheduledDeliveryDate, scheduledDeliveryTime, scheduledMeridiem);
                        if (!scheduled) {
                          return (
                            <p className="text-xs font-bold text-neutral-500 bg-neutral-100 rounded-xl px-4 py-2 text-left">
                              Escribe la hora en formato 12h, por ejemplo 06:30.
                            </p>
                          );
                        }
                        if (scheduled <= new Date()) {
                          return (
                            <p className="text-xs font-bold text-rose-600 bg-rose-50 rounded-xl px-4 py-2 text-left">
                              La fecha y hora deben ser posteriores al momento actual.
                            </p>
                          );
                        }
                        return (
                          <p className="text-xs font-bold text-emerald-600 bg-emerald-50 rounded-xl px-4 py-2 text-left">
                            El cliente verá: <span className="font-black">{scheduled.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })} a las {scheduled.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</span>
                          </p>
                        );
                      })()}
                    </div>
                  ) : (
                    <div role="group" aria-label="Tiempo de preparación estimado" className="grid grid-cols-3 gap-2">
                      {preparationTimePresets.map((preset) => (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => setSelectedPreparationTime(preset.value)}
                          aria-pressed={selectedPreparationTime === preset.value}
                          className={`flex min-h-14 items-baseline justify-center gap-1 rounded-xl border px-2 py-3 text-center transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 ${selectedPreparationTime === preset.value
                            ? 'border-red-700 bg-red-50 text-red-800 ring-1 ring-red-700'
                            : 'border-neutral-200 bg-white text-neutral-800 hover:border-red-200 hover:bg-red-50/50'
                            }`}
                        >
                          <span className="text-lg font-extrabold tabular-nums">{preset.value}</span>
                          <span className="text-xs font-semibold">min</span>
                        </button>
                      ))}
                    </div>
                  )}

                  </div>
              </div>
<div className="shrink-0 border-t border-neutral-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
                <div className="flex items-stretch gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsSelectingPrepTime(false);
                        setIsScheduledMode(false);
                        setScheduledDeliveryDate('');
                        setScheduledDeliveryTime('');
                        setScheduledMeridiem('PM');
                      }}
                      disabled={Boolean(activeActionKey)}
                      className="min-h-12 flex-1 rounded-2xl border border-neutral-300 bg-white px-3 py-3 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Volver
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const scheduled = buildScheduledDeliveryDate(scheduledDeliveryDate, scheduledDeliveryTime, scheduledMeridiem);
                        const isScheduled = isScheduledMode && scheduled !== null && scheduled.getTime() > Date.now();
                        if (isScheduled) {
                          const scheduledAt = scheduled!.toISOString();
                          void runOrderAction(activeIncomingOrder.id, 'accept', { scheduledDeliveryAt: scheduledAt });
                          setIsSelectingPrepTime(false);
                          setIsScheduledMode(false);
                          setScheduledDeliveryDate('');
                          setScheduledDeliveryTime('');
                          setScheduledMeridiem('PM');
                        } else {
                          void runOrderAction(activeIncomingOrder.id, 'accept', { preparationTimeMinutes: selectedPreparationTime });
                          setIsSelectingPrepTime(false);
                        }
                      }}
                      disabled={
                        Boolean(activeActionKey) ||
                        (isScheduledMode && !(() => {
                          const s = buildScheduledDeliveryDate(scheduledDeliveryDate, scheduledDeliveryTime, scheduledMeridiem);
                          return s !== null && s.getTime() > Date.now();
                        })())
                      }
                      className="min-h-12 flex-[1.8] rounded-2xl bg-red-700 px-3 py-3 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {activeActionKey === `${activeIncomingOrder.id}:accept`
                        ? 'Aceptando...'
                        : isScheduledMode
                          ? 'Confirmar y Programar Entrega'
                          : 'Confirmar y Aceptar Pedido'}
                    </button>
                  </div>
              </div>
              </>
            ) : (
              <><div className="min-h-0 flex-1 overscroll-contain overflow-y-auto bg-neutral-50/70 px-4 py-4 sm:px-6 sm:py-5">
              <div className="flex flex-col gap-4">

                {/* LEFT COLUMN: CHEF FOCUS (Items First!) */}
                <div className="space-y-3">
                  {/* COMANDA */}
                  <div className="relative overflow-hidden rounded-[20px] border border-neutral-200 bg-white p-3 shadow-sm sm:p-4">
                    <div className="flex items-center justify-between gap-2 border-b border-neutral-100 pb-2">
                      <h3 className="text-base font-extrabold tracking-tight text-neutral-950">{profile?.businessType === 'RESTAURANT' ? 'Comanda para cocina' : 'Detalle del pedido'}</h3>
                      <span className="shrink-0 rounded-full bg-red-50 px-2 py-1 text-xs font-bold text-red-700">
                        {countOrderProducts(activeIncomingOrder)} {countOrderProducts(activeIncomingOrder) === 1 ? 'Producto' : 'Productos'}
                      </span>
                    </div>

                    <div className="divide-y divide-black/5">
                      {activeIncomingOrder.items && activeIncomingOrder.items.length > 0 ? (
                        activeIncomingOrder.items.map((item) => (
                          <div key={item.id} className="grid grid-cols-[32px_44px_minmax(0,1fr)] items-start gap-2 py-2">
                            <div className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-neutral-950 px-1 text-sm font-extrabold text-white shrink-0 select-none">
                              {item.quantity > 1 ? `x${item.quantity}` : '1'}
                            </div>

                            {item.product?.image ? (
                              <img
                                src={item.product.image}
                                alt={item.product.name}
                                className="h-11 w-11 rounded-xl object-cover border border-black/5 shrink-0"
                                decoding="async"
                              />
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-neutral-50 border border-black/5 text-lg">
                                {profile?.businessType === 'RESTAURANT' ? '🍽️' : '📦'}
                              </div>
                            )}

                            <div className="min-w-0">
                              <p className="break-words text-base font-extrabold leading-snug text-neutral-950">
                                {item.product?.name || 'Producto'}
                              </p>
                              {item.sellBy === 'WEIGHT' && item.weightG ? (
                                <p className="mt-1 text-[13px] font-semibold text-amber-600">
                                  {item.weightG >= 1000 ? `${item.weightG / 1000}kg` : `${item.weightG}g`}
                                </p>
                              ) : null}
                              {item.options && item.options.length > 0 && (
                                <div className="mt-2 flex flex-col gap-1.5">
                                  {item.options.map((opt: any) => (
                                    <div
                                      key={opt.id}
                                      className="inline-flex w-fit items-center rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-[13px] font-bold text-neutral-800"
                                    >
                                      <span className="mr-1.5 text-red-600">+</span> {opt.name}
                                    </div>
                                  ))}
                                </div>
                              )}
                              {item.specialInstructions && (
                                <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-snug text-neutral-600">
                                  <span className="font-semibold text-neutral-700">Nota: </span>{item.specialInstructions}
                                </p>
                              )}
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="py-6 text-sm text-neutral-500">
                          Este pedido no incluye productos detallados.
                        </div>
                      )}
                    </div>
                    {parseStoreNotes(activeIncomingOrder.notes) && (
                      <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3">
                        <p className="text-xs font-black uppercase tracking-[0.2em] text-rose-600 mb-2 flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4" strokeWidth={2.5} />
                          Notas generales del pedido
                        </p>
                        <p className="text-base font-bold leading-relaxed text-rose-950 whitespace-pre-wrap">
                          {parseStoreNotes(activeIncomingOrder.notes)}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
                {/* RIGHT COLUMN: ACTIONS & BILLING */}
                <div className="space-y-3">

                  {/* COMPACT DELIVERY DATA FOR CASHIER */}
                  <div className="rounded-[20px] border border-neutral-200 bg-white p-3 shadow-sm sm:p-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="text-base font-extrabold tracking-tight text-neutral-950">Entrega</h3>
                      <div className="flex flex-wrap justify-end gap-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        (activeIncomingOrder as any).fulfillmentType === 'PICKUP'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-sky-100 text-sky-700'
                      }`}>
                        {(activeIncomingOrder as any).fulfillmentType === 'PICKUP' ? '🛍️ Pick up' : '🛵 Envío'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-bold text-neutral-700">
                        {activeIncomingOrder.paymentMethod === 'CASH' ? '💵 Efectivo'
                          : activeIncomingOrder.paymentMethod === 'CREDIT_CARD' ? '💳 Tarjeta'
                          : 'Pago anterior'}
                      </span>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center gap-3">
                        {activeIncomingOrder.customer?.user?.profilePhoto ? (
                          <img
                            src={activeIncomingOrder.customer.user.profilePhoto}
                            alt={getCustomerFullName(activeIncomingOrder.customer?.user) || 'Cliente'}
                            className="h-10 w-10 rounded-full object-cover border border-neutral-200"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-200 font-bold text-neutral-500 text-sm">
                            {getCustomerInitials(activeIncomingOrder.customer?.user) || 'CL'}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="break-words text-sm font-bold text-neutral-900">
                            {getCustomerFullName(activeIncomingOrder.customer?.user) || 'Cliente'}
                          </p>
                          <p className="mt-0.5 text-xs font-medium text-neutral-600">
                            {formatPhoneDigits(activeIncomingOrder.customer?.user?.phone) || 'Sin teléfono'}
                          </p>
                        </div>
                      </div>
                      {(activeIncomingOrder as any).fulfillmentType === 'PICKUP' ? (
                        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 shadow-sm">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 mb-1">Recoger en sucursal</p>
                          <div className="flex items-center gap-2">
                            <svg className="w-5 h-5 text-emerald-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                            </svg>
                            <span className="text-sm font-bold text-emerald-800">
                              El cliente pasará por su pedido
                            </span>
                          </div>

                        </div>
                      ) : (
                      <div className="rounded-xl bg-neutral-50 p-2.5 border border-black/5">
                        <p className="mb-1 text-xs font-bold text-neutral-500">Dirección</p>
                        <p className="text-sm font-bold leading-snug text-neutral-900">
                          {formatIncomingOrderAddress(activeIncomingOrder.address)}
                        </p>
                        {activeIncomingOrder.address?.reference && (
                          <div className="mt-1.5 text-[12px] text-amber-800 bg-amber-50 rounded-lg p-1.5 font-medium border border-amber-100/50">
                            <span className="font-bold">Ref:</span> {activeIncomingOrder.address.reference}
                          </div>
                        )}
                        <IncomingRouteDistance key={activeIncomingOrder.id} originLatitude={profile?.latitude} originLongitude={profile?.longitude} destinationLatitude={activeIncomingOrder.address?.latitude} destinationLongitude={activeIncomingOrder.address?.longitude} />
                      </div>
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-neutral-100 pt-2">
                      <div><p className="text-xs font-medium text-neutral-500">Total del pedido</p>{!['CASH', 'CREDIT_CARD'].includes(activeIncomingOrder.paymentMethod || '') && <p className="mt-1 text-xs font-bold text-neutral-500">Pago anterior</p>}</div>
                      <p className="text-xl font-black tracking-tight text-neutral-950">
                        {formatCurrency(activeIncomingOrder.totalAmount)}
                      </p>
                    </div>
                    {(activeIncomingOrder as any).fulfillmentType !== 'PICKUP' && (activeIncomingOrder.deliveryFee || 0) > 0 && (
                      <p className="mt-1 text-right text-xs font-medium text-neutral-500">
                        Incluye envío de {formatCurrency(activeIncomingOrder.deliveryFee || 0)}
                      </p>
                    )}

                  {activeIncomingOrder.paymentMethod === 'CASH' && (
                    <p className="mt-1 text-right text-xs font-semibold text-neutral-600">
                      Cobrar en efectivo: {formatCurrency(getRestaurantCollectionAmount(activeIncomingOrder, profile))}
                    </p>
                  )}

                  {activeIncomingOrder.paymentMethod === 'CREDIT_CARD' && (
                    <div className={`mt-3 rounded-2xl border p-3 ${activeIncomingOrder.paymentStatus === 'COMPLETED' ? 'border-emerald-100 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className={`flex h-2 w-2 rounded-full ${activeIncomingOrder.paymentStatus === 'COMPLETED' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                        <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${activeIncomingOrder.paymentStatus === 'COMPLETED' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                          Tarjeta{activeIncomingOrder.paymentStatus === 'COMPLETED' ? ' · pago confirmado' : ' · pago pendiente de confirmar'}
                        </span>
                      </div>
                      {activeIncomingOrder.paymentStatus !== 'COMPLETED' && <p className="text-xs font-medium text-amber-800">Consulta el estado del pago antes de continuar.</p>}
                    </div>
                  )}
                  </div>

                </div>
              </div>
            </div>
            {/* STICKY FOOTER WITH ACTIONS */}
            <div className="shrink-0 border-t border-neutral-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,0.04)] sm:px-7 sm:py-4">
              <div className="flex gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const isCustomerScheduled = Boolean(activeIncomingOrder.scheduledDeliveryAt && !activeIncomingOrder.scheduledDeliveryCustomerAcceptedAt);
                    if (!isCustomerScheduled) {
                      setIsSelectingPrepTime(true);
                      return;
                    }
                    const acceptScheduled = () => void runOrderAction(activeIncomingOrder.id, 'accept', { customerScheduled: true });
                    acceptScheduled();
                  }}
                  disabled={Boolean(activeActionKey)}
                  className="min-h-12 flex-[1.3] rounded-2xl bg-red-700 px-3 py-3 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:px-5"
                >
                  {activeActionKey === `${activeIncomingOrder.id}:accept` ? 'Aceptando...' : 'Aceptar Pedido'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmIncomingRejectId(activeIncomingOrder.id)}
                  disabled={Boolean(activeActionKey)}
                  className="min-h-12 flex-1 rounded-2xl border border-red-200 bg-white px-3 py-3 text-sm font-bold text-neutral-700 transition hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:px-5"
                >
                  {activeActionKey === `${activeIncomingOrder.id}:reject` ? 'Rechazando...' : 'Rechazar Pedido'}
                </button>
              </div>
            </div>
            </>
            )}
          </div>
        </div>
      ) : null}

      {activeIncomingOrder && confirmIncomingRejectId === activeIncomingOrder.id && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="confirm-incoming-reject-title" aria-describedby="confirm-incoming-reject-description" onKeyDown={event => { if (event.key === 'Escape' && !activeActionKey) setConfirmIncomingRejectId(null); }}>
          <div className="w-full max-w-sm rounded-[28px] border border-black/5 bg-white p-6 shadow-[0_28px_90px_rgba(15,15,15,0.3)] dark:border-neutral-700 dark:bg-neutral-900">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-[20px] border border-red-100 bg-red-50 text-[#bb0a0e] shadow-[0_8px_24px_rgba(187,10,14,0.10)] dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              <AlertTriangle className="h-7 w-7" aria-hidden="true" />
            </div>
            <p className="text-center text-[10px] font-extrabold uppercase tracking-[0.15em] text-[#bb0a0e] dark:text-red-300">Confirmación de pedido</p>
            <h2 id="confirm-incoming-reject-title" className="mt-2 text-center text-xl font-extrabold tracking-tight text-neutral-950 dark:text-white">¿Rechazar este pedido?</h2>
            <p id="confirm-incoming-reject-description" className="mt-2 text-center text-sm leading-6 text-neutral-600 dark:text-neutral-300">El cliente será informado del rechazo. Confirma si deseas continuar.</p>
            <div className="mt-5 flex gap-2">
              <button type="button" autoFocus onClick={() => setConfirmIncomingRejectId(null)} className="min-h-12 flex-1 rounded-2xl border border-neutral-300 bg-white px-3 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700">Volver</button>
              <button type="button" disabled={Boolean(activeActionKey)} onClick={() => {
                setConfirmIncomingRejectId(null);
                void runOrderAction(activeIncomingOrder.id, 'reject');
              }} className="min-h-12 flex-1 rounded-2xl bg-[#bb0a0e] px-3 text-sm font-bold text-white transition hover:bg-[#a2080c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50">Sí, rechazar</button>
            </div>
          </div>
        </div>
      )}


      {/* MODAL DE ADVERTENCIA AL CERRAR SESIÓN */}
      {showLogoutWarningModal ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 py-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-warning-title"
          aria-describedby="logout-warning-description"
          onKeyDown={(event) => { if (event.key === 'Escape' && !updatingOperationalStatus) setShowLogoutWarningModal(false); }}
        >
          <div className="wl-logout-dialog">
            <div className="wl-logout-heading">
              <span className="wl-logout-icon" aria-hidden="true"><Store /></span>
              <div><p>Sesión del restaurante</p><h2 id="logout-warning-title">Tu negocio sigue abierto</h2></div>
              <button type="button" aria-label="Cerrar aviso" className="wl-logout-close" disabled={updatingOperationalStatus} onClick={() => setShowLogoutWarningModal(false)}><X aria-hidden="true" /></button>
            </div>
            <p id="logout-warning-description" className="wl-logout-description">Los clientes pueden seguir haciendo pedidos si sales sin cerrar el negocio. Elige cómo deseas continuar.</p>
            {logoutCloseError && <p role="alert" className="wl-logout-error">{logoutCloseError}</p>}
              <div className="wl-logout-actions">
                <button
                  type="button"
                  disabled={updatingOperationalStatus}
                  onClick={async () => {
                    setLogoutCloseError('');
                    const closed = await performStatusUpdate(false);
                    if (!closed) { setLogoutCloseError('No se pudo cerrar el negocio. Revisa tu conexión e inténtalo de nuevo.'); return; }
                    await remoteLogout('Negocio cerrado y sesion terminada.');
                  }}
                  className="wl-logout-primary"
                >
                  {updatingOperationalStatus ? 'Cerrando negocio…' : 'Cerrar negocio y salir'}
                </button>
                <button
                  type="button"
                  disabled={updatingOperationalStatus}
                  onClick={() => {
                    void remoteLogout('Sesion cerrada. Regresaste al login.');
                  }}
                  className="wl-logout-secondary"
                >
                  Salir y dejar abierto
                </button>
                <button type="button" autoFocus disabled={updatingOperationalStatus} onClick={() => setShowLogoutWarningModal(false)} className="wl-logout-cancel">Cancelar</button>
              </div>
          </div>
        </div>
      ) : null}

      {/* MODAL DE DESPACHO EXPRESS QR (REPARTO PROPIO) */}
      {activeQrCodeData ? (() => {
        const deliveryUrl =
          activeQrCodeData.url && /^https?:\/\//i.test(activeQrCodeData.url)
            ? activeQrCodeData.url
            : `${resolveCustomerOrigin()}/reparto/ver/${activeQrCodeData.token}`;

        return (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/65 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delivery-qr-title"
            aria-describedby="delivery-qr-description"
          >
            <div className="relative flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-[28px] border border-black/5 bg-white shadow-2xl dark:border-white/10 dark:bg-zinc-900">
              <div className="flex shrink-0 items-start gap-3 px-5 pb-3 pt-5 sm:px-6">
                <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-red-500 to-red-700 text-white shadow-[0_8px_20px_-8px_rgba(220,38,38,0.9)]">
                  <Bike className="h-6 w-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 id="delivery-qr-title" className="text-[19px] font-black tracking-tight text-neutral-950 dark:text-white">
                    QR de reparto
                  </h3>
                  <p className="mt-1 inline-flex max-w-full items-center rounded-lg bg-neutral-100 px-2.5 py-1 font-mono text-[11px] font-semibold text-neutral-600 dark:bg-zinc-800 dark:text-zinc-300">
                    <span className="truncate">{(() => {
                      const dailyCounter = orders.find(order => order.id === activeQrCodeData.id)?.dailyCounter;
                      return dailyCounter != null ? `Pedido #${String(dailyCounter).padStart(2, '0')}` : 'Número de pedido no disponible';
                    })()}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveQrCodeData(null)}
                  aria-label="Cerrar"
                  title="Cerrar"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-neutral-100 text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-white"
                >
                  <X className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
                <p id="delivery-qr-description" className="mx-auto max-w-xs text-center text-[13px] leading-5 text-neutral-600 dark:text-zinc-300">
                  Pide al repartidor que escanee el código y confirme la recolección.
                </p>
                <div className="mx-auto mt-4 flex w-fit max-w-full items-center justify-center rounded-[26px] border border-neutral-200/80 bg-white p-4 shadow-[0_12px_30px_-16px_rgba(0,0,0,0.4)] dark:border-white/10 dark:bg-zinc-800">
                  <QRCodeSVG value={deliveryUrl} size={208} level="M" includeMargin aria-label="Código QR para abrir el reparto" className="h-auto w-[min(208px,58vw)] max-w-full rounded-lg" />
                </div>
                <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] text-neutral-500 dark:text-zinc-400">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Comparte este código solo con tu equipo.
                </p>
              </div>
              <div className="shrink-0 border-t border-neutral-200/70 bg-white px-5 pb-4 pt-3 dark:border-white/10 dark:bg-zinc-900 sm:px-6 sm:pb-5">
                <a href={deliveryUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-red-600 to-red-700 px-4 text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_10px_24px_-10px_rgba(220,38,38,0.8)] transition hover:from-red-500 hover:to-red-600 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">
                  Abrir reparto en este dispositivo
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        );
      })() : null}

      {handoverPromptOrder ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 py-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="handover-order-title"
        >
          <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="px-5 pt-6 sm:px-6">
              <p className="text-sm font-semibold uppercase tracking-[0.22em] text-emerald-600">{handoverPromptOrder.paymentMethod === 'CASH' ? 'Pago en efectivo' : 'Entrega al repartidor'}</p>
              <h3 id="handover-order-title" className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-neutral-950">
                {handoverPromptOrder.paymentMethod === 'CASH' ? 'Confirmar pago en efectivo' : 'Confirmar entrega al repartidor'}
              </h3>
              <p className="mt-2 text-sm leading-6 text-neutral-600">
                {handoverPromptOrder.paymentMethod === 'CASH'
                  ? 'Confirma que has recibido el dinero en efectivo correspondiente al costo de la comida.'
                  : handoverPromptOrder.handoverPin
                    ? 'Ingresa el PIN que te proporciona el repartidor para confirmar la entrega.'
                    : 'Confirma que entregas el pedido al repartidor. El pago del cliente ya fue procesado.'}
              </p>
              {handoverPromptOrder.paymentMethod !== 'CASH' && (
                <div className="mt-4 rounded-2xl border border-dashed border-rose-200 bg-rose-50/60 p-4">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-rose-500 mb-1">
                    👉 Pagar al repartidor
                  </p>
                  <p className="text-3xl font-black text-rose-700">
                    {formatCurrency(handoverPromptOrder.deliveryFee || 0)}
                  </p>
                  <p className="text-xs text-rose-400 mt-1 leading-tight">Entrega este efectivo al repartidor al recoger el pedido.</p>
                </div>
              )}
              {handoverPromptOrder.paymentMethod === 'CASH' && (
                <div className="mt-4 rounded-2xl border border-emerald-100 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-950/20 p-4">
                  <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400 mb-1">
                    Cobrar al repartidor
                  </p>
                  <p className="text-3xl font-black text-neutral-900 dark:text-zinc-50">
                    {formatCurrency((handoverPromptOrder.totalAmount || 0) - (handoverPromptOrder.deliveryFee || 0))}
                  </p>
                </div>
              )}
            </div>

            <div className="px-5 py-5 sm:px-6">
              {handoverPromptOrder.handoverPin && (
                <div className="mb-5">
                  <div className="flex items-center justify-between mb-2">
                    <label htmlFor="handover-pin" className="text-sm font-medium text-neutral-700">PIN de recolección</label>
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${
                      handoverAttemptsLeft <= 1 ? 'text-rose-500' : 'text-neutral-400'
                    }`}>
                      Intentos: {handoverAttemptsLeft}/3
                    </span>
                  </div>
                  <input
                    type="text"
                    id="handover-pin"
                    maxLength={4}
                    value={handoverPinInput}
                    onChange={(e) => {
                      setHandoverPinInput(e.target.value.replace(/\D/g, ''));
                      if (handoverError) setHandoverError(null);
                    }}
                    className={`mt-2 block w-full rounded-xl border px-4 py-3 text-2xl tracking-[0.5em] text-center font-bold shadow-sm focus:ring-emerald-500 ${
                      handoverError
                        ? 'border-rose-300 focus:border-rose-500 bg-rose-50'
                        : 'border-neutral-300 focus:border-emerald-500'
                    }`}
                    placeholder="0000"
                  />
                  {handoverError && (
                    <p className="mt-2 text-xs font-semibold text-rose-600 text-center">{handoverError}</p>
                  )}
                </div>
              )}

                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setHandoverPromptOrderId(null);
                    setHandoverPinInput('');
                    setHandoverError(null);
                    setHandoverAttemptsLeft(3);
                  }}
                  className="rounded-full px-5 py-3 text-sm font-semibold text-neutral-600 transition hover:bg-neutral-100"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (handoverPromptOrder.paymentMethod === 'CASH') {
                      const handleCashHandover = async () => {
                        setActiveActionKey(`${handoverPromptOrder.id}:handover`);
                        try {
                          await requestJson<SuccessResponse<any>>({
                            apiBase,
                            path: `/restaurant-panel/pedidos/${handoverPromptOrder.id}/handover`,
                            token,
                            options: {
                              method: 'PATCH',
                              body: JSON.stringify({}),
                            },
                            fallbackMessage: 'Error al entregar el pedido.',
                            retry: { attempts: 1, backoffMs: 400 },
                          });
                          await requestJson<SuccessResponse<any>>({
                            apiBase,
                            path: `/restaurant-panel/pedidos/${handoverPromptOrder.id}/confirmar-pago-efectivo`,
                            token,
                            options: {
                              method: 'PATCH',
                              body: JSON.stringify({}),
                            },
                            fallbackMessage: 'Error al confirmar el pago.',
                            retry: { attempts: 1, backoffMs: 400 },
                          });
                          await loadOrdersOnly();
                          setHandoverPromptOrderId(null);
                          setHandoverPinInput('');
                          setHandoverError(null);
                          setHandoverAttemptsLeft(3);
                        } catch (err) {
                          const msg = getRequestErrorMessage(err, 'Error al procesar la entrega.');
                          pushToast('error', 'Error', msg);
                          try { await loadOrdersOnly(); } catch {}
                        } finally {
                          setActiveActionKey(null);
                        }
                      };
                      void handleCashHandover();
                    } else {
                      const handlePrepaidHandover = async () => {
                        const actionKey = `${handoverPromptOrder.id}:handover`;
                        setActiveActionKey(actionKey);
                        setHandoverError(null);
                        try {
                          await requestJson<SuccessResponse<any>>({
                            apiBase,
                            path: `/restaurant-panel/pedidos/${handoverPromptOrder.id}/handover`,
                            token,
                            options: {
                              method: 'PATCH',
                              body: JSON.stringify({ pin: handoverPinInput }),
                            },
                            fallbackMessage: 'Error al confirmar la entrega.',
                            retry: { attempts: 0 },
                          });
                          await loadOrdersOnly();
                          setHandoverPromptOrderId(null);
                          setHandoverPinInput('');
                          setHandoverError(null);
                          setHandoverAttemptsLeft(3);
                          pushToast('success', 'Entrega confirmada', 'El pedido fue entregado al repartidor exitosamente.');
                        } catch (err) {
                          const msg = getRequestErrorMessage(err, '');
                          if (msg.includes('PIN_RESET') || msg.includes('PIN agotado')) {
                            setHandoverError('🔁 PIN agotado. Se generó un nuevo PIN. Pídelo al repartidor.');
                            setHandoverPinInput('');
                            setHandoverAttemptsLeft(3);
                            pushToast('info', '🔄 Nuevo PIN', 'El PIN anterior expiró. Pídelo al repartidor nuevamente.');
                          } else if (msg.includes('PIN incorrecto')) {
                            const match = msg.match(/Intento (\d+)\/3/);
                            const attempt = match ? parseInt(match[1]) : 0;
                            setHandoverAttemptsLeft(3 - attempt);
                            setHandoverError(`❌ PIN incorrecto. Intento ${attempt}/3.`);
                            setHandoverPinInput('');
                            pushToast('error', 'PIN incorrecto', `Intento ${attempt}/3.`);
                          } else {
                            setHandoverError(msg || 'Error al confirmar la entrega.');
                            pushToast('error', 'Error', msg || 'Error al confirmar la entrega.');
                          }
                          try { await loadOrdersOnly(); } catch {}
                        } finally {
                          setActiveActionKey(null);
                        }
                      };
                      void handlePrepaidHandover();
                    }
                  }}
                  disabled={Boolean(activeActionKey) || Boolean(handoverPromptOrder.handoverPin && handoverPinInput.length < 4)}
                  className="rounded-full bg-[#bb0a0e] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#a2080c] disabled:cursor-not-allowed disabled:bg-red-300"
                >
                  {activeActionKey === `${handoverPromptOrder.id}:handover` ? 'Procesando...' : 'Confirmar entrega'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {pickupConfirmOrder ? (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-neutral-950/60 backdrop-blur-sm animate-fade-in sm:items-center sm:p-5"
          onClick={() => { if (!pickupConfirmSaving) closePickupConfirm(); }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="pickup-confirm-title"
            className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-black/5 bg-white text-neutral-950 shadow-[0_32px_110px_rgba(15,15,15,0.35)] animate-scale-up dark:border-zinc-800 dark:bg-zinc-950 dark:text-white sm:max-h-[calc(100dvh-3rem)] sm:rounded-[28px]"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (activeActionKey || (pickupConfirmOrder.hasPickupPin && pickupConfirmPinInput.length < 4)) return;
              const orderId = pickupConfirmOrder.id;
              setActiveActionKey(`${orderId}:marcarRecogido`);
              setPickupConfirmError(null);
              try {
                await requestJson<SuccessResponse<any>>({
                  apiBase,
                  path: `/restaurant-panel/pedidos/${orderId}/marcar-recogido`,
                  token,
                  options: {
                    method: 'PATCH',
                    body: JSON.stringify(
                      pickupConfirmOrder.hasPickupPin
                        ? { pin: pickupConfirmPinInput }
                        : {}
                    ),
                  },
                  fallbackMessage: 'Error al confirmar la recolección.',
                  retry: { attempts: 0 },
                });
                await loadOrdersOnly();
                closePickupConfirm();
                pushToast('success', 'Recolección confirmada', 'El pedido fue marcado como recogido exitosamente.');
              } catch (err) {
                const msg = getRequestErrorMessage(err, '');
                if (msg.includes('PIN_RESET') || msg.includes('PIN agotado') || msg.includes('PIN actualizado')) {
                  setPickupConfirmError('🔁 PIN actualizado. Pídelo al cliente.');
                  setPickupConfirmPinInput('');
                  setPickupConfirmAttemptsLeft(3);
                  pushToast('info', '🔄 Nuevo PIN', 'El PIN fue renovado. Pídelo al cliente.');
                } else if (msg.includes('PIN incorrecto')) {
                  const match = msg.match(/Intento (\d+)\/3/);
                  const attempt = match ? parseInt(match[1]) : 0;
                  setPickupConfirmAttemptsLeft(3 - attempt);
                  setPickupConfirmError(`❌ PIN incorrecto. Intento ${attempt}/3.`);
                  setPickupConfirmPinInput('');
                  pushToast('error', 'PIN incorrecto', `Intento ${attempt}/3.`);
                } else {
                  setPickupConfirmError(msg || 'Error al confirmar la recolección.');
                  pushToast('error', 'Error', msg || 'Error al confirmar la recolección.');
                }
                try { await loadOrdersOnly(); } catch {}
              } finally {
                setActiveActionKey(null);
              }
            }}
          >
            <div className="flex shrink-0 justify-center pt-2.5 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-11 rounded-full bg-neutral-200 dark:bg-zinc-700" />
            </div>

            {/* Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-2 sm:px-7 sm:pt-5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900/50">
                  <ShoppingBag className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-600 dark:text-emerald-400">Recolección</p>
                  <h3 id="pickup-confirm-title" className="truncate text-lg font-black tracking-[-0.02em] sm:text-xl">
                    Confirmar recolección
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={closePickupConfirm}
                disabled={pickupConfirmSaving}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-800 active:scale-90 disabled:opacity-50 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                aria-label="Cerrar"
              >
                <X className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 sm:px-7 sm:pb-6">
              <div className="grid gap-4">
                {/* Contexto del pedido */}
                <div className="rounded-2xl border border-black/5 bg-neutral-50/80 p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-400">Pedido</p>
                      <p className="mt-0.5 truncate text-sm font-extrabold text-neutral-950 dark:text-white">{pickupConfirmOrderLabel}</p>
                      {pickupConfirmCustomerName && (
                        <p className="mt-0.5 truncate text-xs font-medium text-neutral-500 dark:text-zinc-400">{pickupConfirmCustomerName}</p>
                      )}
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                      pickupConfirmIsCash
                        ? 'border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
                        : 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                    }`}>
                      {pickupConfirmIsCash ? <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> : <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />}
                      {pickupConfirmIsCash ? 'Efectivo' : pickupConfirmOrder.paymentStatus === 'COMPLETED' ? 'Pagado' : 'Tarjeta'}
                    </span>
                  </div>
                  <div className="mt-3 flex items-end justify-between gap-3 border-t border-black/5 pt-3 dark:border-white/10">
                    <span className="text-[11px] font-semibold text-neutral-500 dark:text-zinc-400">
                      {pickupConfirmIsCash ? 'Total a cobrar' : 'Total del pedido'}
                    </span>
                    <span className="text-2xl font-black leading-none tracking-[-0.03em] tabular-nums text-neutral-950 dark:text-white">
                      {formatCurrency(pickupConfirmOrder.totalAmount || 0)}
                    </span>
                  </div>
                </div>

                {pickupConfirmOrder.hasPickupPin ? (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <label htmlFor="pickup-pin" className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-neutral-500 dark:text-zinc-400">
                        PIN de recolección
                      </label>
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.06em] ${
                        pickupConfirmAttemptsLeft <= 1
                          ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                          : pickupConfirmAttemptsLeft === 2
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'bg-neutral-100 text-neutral-500 dark:bg-zinc-800 dark:text-zinc-300'
                      }`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${
                          pickupConfirmAttemptsLeft <= 1 ? 'bg-rose-500' : pickupConfirmAttemptsLeft === 2 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`} aria-hidden="true" />
                        {pickupConfirmAttemptsLeft} intento{pickupConfirmAttemptsLeft === 1 ? '' : 's'}
                      </span>
                    </div>
                    <input
                      type="text"
                      id="pickup-pin"
                      maxLength={4}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="one-time-code"
                      enterKeyHint="done"
                      autoFocus
                      value={pickupConfirmPinInput}
                      onChange={(e) => {
                        setPickupConfirmPinInput(e.target.value.replace(/\D/g, ''));
                        if (pickupConfirmError) setPickupConfirmError(null);
                      }}
                      aria-invalid={Boolean(pickupConfirmError)}
                      aria-describedby={pickupConfirmError ? 'pickup-pin-error' : 'pickup-pin-help'}
                      className={`block h-16 w-full rounded-2xl border-2 bg-white px-4 text-center font-mono text-[28px] font-black tracking-[0.55em] tabular-nums text-neutral-950 shadow-inner outline-none transition placeholder:text-neutral-200 focus:ring-4 dark:bg-zinc-900 dark:text-white dark:placeholder:text-zinc-700 ${
                        pickupConfirmError
                          ? 'border-rose-400 bg-rose-50/50 focus:border-rose-500 focus:ring-rose-500/15 dark:bg-rose-950/20'
                          : 'border-neutral-200 focus:border-emerald-500 focus:ring-emerald-500/15 dark:border-zinc-700'
                      }`}
                      placeholder="0000"
                    />
                    <p id="pickup-pin-help" className="mt-2 text-center text-[11px] font-medium text-neutral-400 dark:text-zinc-500">
                      Pídelo al cliente antes de entregar el pedido.
                    </p>
                    {pickupConfirmError && (
                      <div
                        id="pickup-pin-error"
                        role="alert"
                        className="mt-3 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                        <span>{pickupConfirmError}</span>
                      </div>
                    )}
                  </div>
                ) : pickupConfirmIsCash ? (
                  <div className="flex items-start gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/70 px-4 py-3.5 dark:border-amber-500/25 dark:bg-amber-950/20">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-amber-700 shadow-sm dark:bg-amber-500/10 dark:text-amber-300">
                      <Banknote className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-amber-900 dark:text-amber-200">Cobro en efectivo</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/80 dark:text-amber-300/80">
                        Recibe el pago completo antes de liberar el pedido.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3 rounded-2xl border border-amber-200/80 bg-amber-50/70 px-4 py-3.5 dark:border-amber-500/25 dark:bg-amber-950/20">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-amber-700 shadow-sm dark:bg-amber-500/10 dark:text-amber-300">
                      <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-amber-900 dark:text-amber-200">Este pedido aún no tiene PIN</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/80 dark:text-amber-300/80">
                        Genera uno nuevo para que el cliente pueda consultarlo y mostrártelo al recoger.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="shrink-0 border-t border-black/5 bg-white/95 px-5 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-3.5 backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-950/95 sm:px-7 sm:pb-5">
              <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closePickupConfirm}
                  disabled={pickupConfirmSaving}
                  className="min-h-12 w-full rounded-2xl border border-black/10 bg-white px-5 py-3 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 active:scale-[0.98] disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 sm:w-auto"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    Boolean(activeActionKey) ||
                    Boolean(pickupConfirmOrder.hasPickupPin && pickupConfirmPinInput.length < 4)
                  }
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#bb0a0e] px-5 py-3 text-sm font-bold text-white shadow-[0_8px_20px_-8px_rgba(187,10,14,0.7)] transition hover:bg-[#94070b] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400 disabled:shadow-none dark:bg-red-700 dark:hover:bg-red-800 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 sm:w-auto sm:min-w-[168px]"
                >
                  {pickupConfirmSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Procesando...
                    </>
                  ) : !pickupConfirmOrder.hasPickupPin && !pickupConfirmIsCash ? (
                    'Generar PIN'
                  ) : !pickupConfirmOrder.hasPickupPin && pickupConfirmIsCash ? (
                    'Confirmar pago y entrega'
                  ) : (
                    'Confirmar recolección'
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : null}

      {acceptancePromptOrder ? (() => {
        const isScheduled = acceptancePromptIsCustomerScheduled;
        const scheduledDate = acceptancePromptOrder.scheduledDeliveryAt
          ? new Date(acceptancePromptOrder.scheduledDeliveryAt)
          : null;
        const scheduledDayLabel = scheduledDate
          ? scheduledDate.toLocaleDateString('es-MX', {
              timeZone: 'America/Mexico_City',
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : '';
        const scheduledTimeLabel = scheduledDate
          ? scheduledDate.toLocaleTimeString('es-MX', {
              timeZone: 'America/Mexico_City',
              hour: '2-digit',
              minute: '2-digit',
            })
          : '';
        const busyAccepting = activeActionKey === `${acceptancePromptOrder.id}:accept`;
        return (
          <div
            className="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-black/60 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur-sm sm:items-center sm:px-4 sm:py-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="accept-order-title"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !activeActionKey) setAcceptancePromptOrderId(null);
            }}
          >
            <div className="flex max-h-[calc(100dvh-1.75rem)] w-full max-w-[560px] flex-col overflow-hidden rounded-[24px] bg-white text-neutral-950 shadow-[0_28px_90px_rgba(15,15,15,0.34)] dark:bg-zinc-950 dark:text-white sm:max-h-[calc(100dvh-2.5rem)]">
              <div className="shrink-0 border-b border-black/10 px-4 py-4 dark:border-zinc-800 sm:px-6">
                <div className="flex items-start gap-3">
                  <span
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${
                      isScheduled
                        ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                        : 'bg-red-50 text-[#bb0a0e] dark:bg-red-950/30 dark:text-red-300'
                    }`}
                    aria-hidden="true"
                  >
                    {isScheduled ? <CalendarDays className="h-5 w-5" /> : <Clock className="h-5 w-5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#bb0a0e] dark:text-red-300 sm:text-xs">
                      {isScheduled ? 'Aceptar pedido programado' : 'Aceptar pedido'}
                    </p>
                    <h3 id="accept-order-title" className="mt-1 text-lg font-extrabold leading-tight tracking-[-0.03em] sm:text-2xl">
                      {isScheduled ? 'Confirma el día y la hora programados' : 'Define el tiempo estimado de preparación'}
                    </h3>
                    <p className="mt-1.5 text-xs leading-5 text-neutral-600 dark:text-neutral-300 sm:text-sm sm:leading-6">
                      {acceptancePromptOrder.orderReference}
                      {isScheduled
                        ? ' · Revisa el día y la hora elegidos por el cliente antes de aceptar.'
                        : ' · El cliente verá una llegada aproximada calculada con este tiempo de preparación más el traslado estimado.'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
                {isScheduled ? (
                  <div className="rounded-2xl border border-sky-200/80 bg-sky-50/70 p-3.5 dark:border-sky-900/50 dark:bg-sky-950/20 sm:p-4">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden="true" />
                      <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-sky-700 dark:text-sky-300">Programado por el cliente</p>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-[1.55fr_1fr]">
                      <div className="rounded-xl border border-sky-200/70 bg-white px-3.5 py-3 dark:border-sky-900/50 dark:bg-zinc-900/70">
                        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">Día de entrega</p>
                        <p className="mt-1 text-sm font-extrabold leading-snug text-neutral-950 first-letter:uppercase dark:text-white sm:text-base">{scheduledDayLabel}</p>
                      </div>
                      <div className="rounded-xl border border-sky-200/70 bg-white px-3.5 py-3 dark:border-sky-900/50 dark:bg-zinc-900/70">
                        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">Hora de entrega</p>
                        <p className="mt-1 whitespace-nowrap text-2xl font-black leading-none tabular-nums text-sky-700 dark:text-sky-300">{scheduledTimeLabel}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-neutral-600 dark:text-neutral-300">
                      Al aceptar se conserva esta fecha y hora. No hace falta definir tiempo de preparación; si después ocupas más tiempo, podrás agregarlo desde el pedido.
                    </p>
                  </div>
                ) : (
                  <>
                    <div role="group" aria-label="Tiempo de preparación estimado" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {preparationTimePresets.map((preset) => {
                        const selected = selectedPreparationTime === preset.value;
                        return (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => setSelectedPreparationTime(preset.value)}
                            aria-pressed={selected}
                            className={`flex min-h-[68px] flex-col items-start justify-center gap-0.5 rounded-2xl border px-3.5 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 ${
                              selected
                                ? 'border-[#bb0a0e] bg-red-50 ring-1 ring-[#bb0a0e] dark:bg-red-950/30'
                                : 'border-black/10 bg-white hover:border-red-200 hover:bg-red-50/50 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:bg-zinc-800'
                            }`}
                          >
                            <span className="text-base font-extrabold text-neutral-950 dark:text-white">{preset.label}</span>
                            <span className="line-clamp-2 text-[11px] leading-4 text-neutral-600 dark:text-neutral-400">{preset.description}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-black/10 bg-neutral-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/60">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
                      <p className="text-xs leading-5 text-neutral-600 dark:text-neutral-300 sm:text-sm">
                        Entrega estimada para el cliente:{' '}
                        <span className="font-extrabold text-neutral-950 dark:text-white">
                          {formatDate(
                            calculateEstimatedArrivalPreview(
                              selectedPreparationTime,
                              profile?.maxDeliveryTime ?? 0
                            ).toISOString()
                          )}
                        </span>
                      </p>
                    </div>
                  </>
                )}
              </div>

              <div className="shrink-0 border-t border-black/10 bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 dark:border-zinc-800 dark:bg-zinc-950 sm:px-6 sm:py-4">
                <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setAcceptancePromptOrderId(null)}
                    disabled={Boolean(activeActionKey)}
                    className="min-h-12 rounded-2xl border border-black/10 bg-white px-4 py-3 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-neutral-200 dark:hover:bg-zinc-800 sm:w-auto sm:rounded-full sm:px-5"
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (isScheduled) {
                        void runOrderAction(acceptancePromptOrder.id, 'accept', { customerScheduled: true });
                        return;
                      }
                      void runOrderAction(acceptancePromptOrder.id, 'accept', {
                        preparationTimeMinutes: selectedPreparationTime,
                      });
                    }}
                    disabled={Boolean(activeActionKey)}
                    className="min-h-12 rounded-2xl bg-[#bb0a0e] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#94070b] disabled:cursor-not-allowed disabled:bg-red-300 dark:bg-red-700 dark:hover:bg-red-800 sm:w-auto sm:rounded-full sm:px-5"
                  >
                    {busyAccepting
                      ? isScheduled ? 'Aceptando...' : 'Confirmando aceptación...'
                      : isScheduled ? 'Aceptar pedido programado' : 'Confirmar y aceptar'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })() : null}
      {showSaveSuccessModal ? (
        <div className="wl-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="save-success-title" aria-describedby="save-success-description" onClick={event => { if (event.target === event.currentTarget) setShowSaveSuccessModal(false); }} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setShowSaveSuccessModal(false); } }}>
          <div className="wl-confirm-card" onClick={event => event.stopPropagation()}>
            <div className="wl-confirm-check" aria-hidden="true">
              <Check className="h-8 w-8" strokeWidth={2.5} aria-hidden="true" />
            </div>
            <p className="wl-confirm-eyebrow">Configuración del restaurante</p>
            <h3 id="save-success-title" className="wl-confirm-title">Cambios guardados</h3>
            <p id="save-success-description" className="wl-confirm-description">
              Tus cambios se guardaron correctamente.
            </p>
            <button
              type="button"
              autoFocus
              onClick={() => setShowSaveSuccessModal(false)}
              className="wl-confirm-primary"
            >
              Entendido
            </button>
          </div>
        </div>
      ) : null}
      {statusToast ? (
        <div className="wl-confirm-overlay" role="status" aria-live="polite" onClick={() => setStatusToast(null)}>
          <div className="wl-confirm-card" onClick={event => event.stopPropagation()}>
            <span className="wl-confirm-check" aria-hidden="true">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {statusToast.type === 'open' ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                ) : statusToast.type === 'close' ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : statusToast.type === 'pause' ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                )}
              </svg>
            </span>
            <p className="wl-confirm-eyebrow">Estado del negocio</p>
            <h3 className="wl-confirm-title">{statusToast.title}</h3>
            <p className="wl-confirm-description">{statusToast.description}</p>
          </div>
        </div>
      ) : null}
      {showCloseConfirmModal ? (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 px-3 pb-3 pt-6 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="absolute inset-0" onClick={() => setShowCloseConfirmModal(false)} />
          <div role="dialog" aria-modal="true" aria-labelledby="close-business-title" aria-describedby="close-business-description" className="relative w-full max-w-[420px] rounded-[28px] border border-black/5 bg-white p-5 shadow-[0_28px_90px_rgba(15,15,15,0.34)] sm:p-6">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-700">
                <Minus className="h-7 w-7" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div><p className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-500">Estado del negocio</p><h3 id="close-business-title" className="mt-1 text-xl font-extrabold tracking-tight text-neutral-950">¿Cerrar negocio?</h3></div>
            </div>
            <div id="close-business-description" className="mt-5 rounded-2xl bg-neutral-50 px-4 py-3.5 text-sm leading-relaxed text-neutral-700">
              <p className="font-bold text-neutral-900">Dejarás de recibir pedidos nuevos.</p>
              <p className="mt-1">Los pedidos en curso continúan.</p>
            </div>
            <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={() => setShowCloseConfirmModal(false)}
                className="min-h-12 flex-1 rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowCloseConfirmModal(false);
                  await performStatusUpdate(false);
                }}
                className="min-h-12 flex-1 rounded-2xl bg-red-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-2"
              >
                Cerrar negocio
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {isCategoryModalOpen ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 px-4 py-5">
          <div className="w-full max-w-[560px] rounded-[28px] bg-white p-5 shadow-[0_28px_90px_rgba(15,15,15,0.34)] sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-neutral-400">Mi tienda</p>
                <h3 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-neutral-950">
                  Nueva categoria
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCategoryModalOpen(false)}
                className="rounded-full border border-black/10 px-4 py-2 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-100"
              >
                Cerrar
              </button>
            </div>

            <div className="mt-6 grid gap-4">
              <Field
                label="Nombre de la categoria"
                value={newCategoryName}
                onChange={setNewCategoryName}
                placeholder="Tacos, Bebidas, Postres..."
              />
              <div className="wl-category-icon-picker">
                <p className="wl-category-icon-label">Icono <span>Opcional · {CATEGORY_ICON_LIBRARY.length} iconos en {CATEGORY_ICON_GROUPS.length} categorías</span></p>
                <input
                  type="search"
                  className="wl-category-icon-search"
                  placeholder="Buscar: pizza, café, helado…"
                  value={categoryIconSearch}
                  onChange={(event) => setCategoryIconSearch(event.target.value)}
                />
                <div className="wl-category-icon-options">
                  <button
                    type="button"
                    aria-pressed={!newCategoryIcon}
                    onClick={() => setNewCategoryIcon('')}
                    className={!newCategoryIcon ? 'is-selected' : ''}
                    title="Automático"
                  >
                    <Sparkles aria-hidden="true" />
                  </button>
                  {filterCategoryIcons(categoryIconSearch).map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      aria-pressed={newCategoryIcon === choice.id}
                      onClick={() => setNewCategoryIcon(choice.id)}
                      className={newCategoryIcon === choice.id ? 'is-selected' : ''}
                      title={`${choice.label} · ${choice.group}`}
                    >
                      <CategoryIcon name={choice.id} />
                    </button>
                  ))}
                </div>
                {filterCategoryIcons(categoryIconSearch).length === 0 && <p className="wl-category-icon-empty">No hay iconos para “{categoryIconSearch}”.</p>}
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => void createCategory()}
                disabled={creatingCategory || !newCategoryName.trim()}
                className="rounded-full bg-neutral-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                {creatingCategory ? 'Creando...' : 'Crear categoria'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {isDeleteProductModalOpen ? (
        <div className="wl-cm-overlay fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:px-4 sm:py-5">
          <div className="wl-cm-sheet w-full max-w-[440px]">
            <div className="wl-cm-icon" aria-hidden="true"><Trash2 className="h-6 w-6" /></div>
            <p className="wl-cm-kicker">Eliminar producto</p>
            <h3 className="wl-cm-title">¿Quieres eliminar este producto?</h3>
            <p className="wl-cm-desc">
              {deletingProductName
                ? `Se eliminará "${deletingProductName}" de tu menú publicado.`
                : 'Se eliminará este producto de tu menú publicado.'}
            </p>
            <div className="wl-cm-actions">
              <button
                type="button"
                onClick={() => {
                  setIsDeleteProductModalOpen(false);
                  setDeletingProductId(null);
                  setDeletingProductName('');
                }}
                disabled={deletingProduct}
                className="wl-cm-cancel"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void deleteProduct()}
                disabled={deletingProduct}
                className="wl-cm-danger"
              >
                {deletingProduct ? 'Eliminando...' : 'Eliminar producto'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {isProductModalOpen ? (
        <div
          className="wl-pm-overlay fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:px-4 sm:py-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              setIsProductModalOpen(false);
              setProductImageValidationError('');
              setProductConfigInherited(false);
              return;
            }
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              submitProductNow();
            }
          }}
        >
          <div className="wl-pm-sheet relative flex w-full flex-col overflow-hidden">
            <div className="wl-pm-grip flex shrink-0 justify-center pt-2.5 sm:hidden" aria-hidden="true">
              <span className="h-1 w-10 rounded-full" />
            </div>

            <div className="wl-pm-header relative shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="wl-pm-header-icon" aria-hidden="true">
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                  </span>
                  <div className="min-w-0">
                    <h3 id="product-modal-title" className="wl-pm-title truncate">
                      {productDraft.id ? 'Editar producto' : 'Nuevo producto'}
                    </h3>
                    <p className="wl-pm-subtitle">
                      {profile?.businessType === 'RESTAURANT' ? 'Información, precios y extras de tu platillo.' : 'Información, precios y variantes de tu producto.'}
                    </p>
                    {productConfigInherited && !productDraft.id ? (
                      <div className="wl-pm-inherited mt-2">
                        <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                        <span>Configuración heredada del último producto</span>
                        <button
                          type="button"
                          onClick={resetInheritedProductConfig}
                          className="wl-pm-inherited-reset"
                        >
                          Restablecer
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsProductModalOpen(false);
                    setProductImageValidationError('');
                    setProductConfigInherited(false);
                    setProductDraft(buildEmptyProductDraft(categories[0]?.id || ''));
                  }}
                  className="wl-pm-close"
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" strokeWidth={2} />
                </button>
              </div>
            </div>

            {/* Scrollable Content */}
            <div ref={productModalScrollRef} className="wl-pm-body relative min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: 'touch' }}>
              <div className="wl-pm-sections">

                {/* 1. Información Básica */}
                <section>
                  <div className="wl-pm-section-head"><span>1</span><h4>Información básica</h4></div>
                  <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm min-[420px]:p-5 sm:p-6">
                    <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
                      <label className="wl-pm-field sm:col-span-2">
                        <span>Categoría</span>
                        <select
                          value={productDraft.categoryId}
                          onChange={(event) =>
                            setProductDraft((current) => ({ ...current, categoryId: event.target.value }))
                          }
                        >
                          <option value="">Selecciona una categoría...</option>
                          {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Field
                        label={profile?.businessType === 'RESTAURANT' ? 'Nombre del Platillo' : 'Nombre del Producto'}
                        value={productDraft.name}
                        onChange={(value) => setProductDraft((current) => ({ ...current, name: value }))}
                        placeholder={profile?.businessType === 'RESTAURANT' ? 'Ej: Hamburguesa Clásica' : 'Ej: Camiseta Deportiva'}
                        inputRef={productNameInputRef}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
                            event.preventDefault();
                            productPriceInputRef.current?.focus();
                          }
                        }}
                      />
                      <div className="sm:col-span-2">
                        <TextAreaField
                          label="Descripción"
                          value={productDraft.description}
                          onChange={(value) =>
                            setProductDraft((current) => ({ ...current, description: value }))
                          }
                          placeholder={profile?.businessType === 'RESTAURANT' ? 'Describe los ingredientes, la porción o lo que hace especial a este producto...' : 'Describe las características, talla, material o lo que hace especial a este producto...'}
                        />
                      </div>
                    </div>
                  </div>
                </section>

                {/* 2. Precios e Imagen */}
                <section>
                  <div className="wl-pm-section-head"><span>2</span><h4>Precio e imagen</h4></div>
                  <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm min-[420px]:p-5 sm:p-6">
                    <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
                      {/* Tipo de venta */}
                      <div className="sm:col-span-2">
                        <div className="wl-pm-segment">
                          <button
                            type="button"
                            onClick={() => setProductDraft((current) => ({ ...current, sellBy: 'UNIT' }))}
                            aria-pressed={productDraft.sellBy === 'UNIT'}
                            className={`wl-pm-segment-btn ${
                              productDraft.sellBy === 'UNIT'
                                ? 'is-active'
                                : ''
                            }`}
                          >
                            Por pieza
                          </button>
                          <button
                            type="button"
                            onClick={() => setProductDraft((current) => ({ ...current, sellBy: 'WEIGHT' }))}
                            aria-pressed={productDraft.sellBy === 'WEIGHT'}
                            className={`wl-pm-segment-btn ${
                              productDraft.sellBy === 'WEIGHT'
                                ? 'is-active'
                                : ''
                            }`}
                          >
                            Por peso (kg)
                          </button>
                        </div>
                      </div>

                      {productDraft.sellBy === 'UNIT' ? (
                        <Field
                          label="Precio ($)"
                          value={productDraft.price}
                          onChange={(value) => { const next = decimalInput(value); if (next !== null) setProductDraft((current) => ({ ...current, price: next })); }}
                          placeholder="0.00"
                          inputMode="decimal"
                          inputRef={productPriceInputRef}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey) {
                              event.preventDefault();
                              submitProductNow();
                            }
                          }}
                        />
                      ) : (
                        <Field
                          label="Precio por kg ($)"
                          value={productDraft.unitPrice}
                          onChange={(value) => { const next = decimalInput(value); if (next !== null) setProductDraft((current) => ({ ...current, unitPrice: next, price: next })); }}
                          placeholder="0.00"
                          inputMode="decimal"
                          inputRef={productPriceInputRef}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey) {
                              event.preventDefault();
                              submitProductNow();
                            }
                          }}
                        />
                      )}
                      <div>
                        <Field
                          label={productDraft.sellBy === 'UNIT' ? 'Precio de oferta ($)' : 'Precio de oferta por kg ($)'}
                          value={productDraft.discountPrice || ''}
                          onChange={(value) => { const next = decimalInput(value); if (next !== null) setProductDraft((current) => ({ ...current, discountPrice: next })); }}
                          placeholder="Opcional"
                          inputMode="decimal"
                        />
                      </div>

                      {productDraft.sellBy === 'UNIT' && (
                        <div className="sm:col-span-2 rounded-2xl border border-emerald-200/60 bg-emerald-50/40 p-4">
                          <label className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.1em] text-emerald-700">
                            <input
                              type="checkbox"
                              checked={productDraft.promoType === 'MULTI_BUY'}
                              onChange={(event) =>
                                setProductDraft((current) => ({
                                  ...current,
                                  promoType: event.target.checked ? 'MULTI_BUY' : null,
                                  ...(event.target.checked
                                    ? {}
                                    : { promoBuyQuantity: '', promoPayQuantity: '' }),
                                }))
                              }
                              className="h-4 w-4 accent-emerald-600"
                            />
                            Promoción por cantidad (2x1, 3x2...)
                          </label>
                          {productDraft.promoType === 'MULTI_BUY' && (
                            <div className="mt-3 grid gap-4 sm:grid-cols-2">
                              <Field
                                label="Comprar (cantidad)"
                                value={productDraft.promoBuyQuantity || ''}
                                onChange={(value) => { if (/^\d*$/.test(value)) setProductDraft((current) => ({ ...current, promoBuyQuantity: value })); }}
                                placeholder="ej. 3"
                                inputMode="numeric"
                              />
                              <Field
                                label="Pagar (cantidad)"
                                value={productDraft.promoPayQuantity || ''}
                                onChange={(value) => { if (/^\d*$/.test(value)) setProductDraft((current) => ({ ...current, promoPayQuantity: value })); }}
                                placeholder="ej. 2"
                                inputMode="numeric"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {productDraft.sellBy === 'WEIGHT' && (() => {
                        const minGrams = Number(productDraft.minWeightG) || 0;
                        const maxGrams = Number(productDraft.maxWeightG) || 0;
                        const pricePerKg = Number(productDraft.unitPrice) || 0;
                        const presets = [...(productDraft.weightPresets || [])].sort((a, b) => a - b);

                        const exampleWeights = Array.from(
                          new Set([250, 500, 1000].filter((w) => w >= minGrams && w <= maxGrams)),
                        ).sort((a, b) => a - b);

                        const handleAddPreset = () => {
                          const grams = unitToGrams(presetInput, weightUnit);
                          const min = Number(productDraft.minWeightG) || 0;
                          const max = Number(productDraft.maxWeightG) || 0;
                          if (grams === null) {
                            setPresetInputError('Escribe un peso válido (ej. 500 o 1.5).');
                            return;
                          }
                          if (min > 0 && grams < min) {
                            setPresetInputError(`El mínimo permitido es ${formatWeight(min)}.`);
                            return;
                          }
                          if (max > 0 && grams > max) {
                            setPresetInputError(`El máximo permitido es ${formatWeight(max)}.`);
                            return;
                          }
                          if ((productDraft.weightPresets || []).includes(grams)) {
                            setPresetInputError('Ese peso ya está en la lista.');
                            return;
                          }
                          setPresetInputError('');
                          setPresetInput('');
                          setProductDraft((c) => ({
                            ...c,
                            weightPresets: [...(c.weightPresets || []), grams].sort((a, b) => a - b),
                          }));
                        };

                        const handleMinChange = (v: string) => {
                          const grams = unitToGrams(v, weightUnit);
                          setProductDraft((c) => ({ ...c, minWeightG: grams !== null && grams > 0 ? String(grams) : '' }));
                        };

                        const handleMaxChange = (v: string) => {
                          const grams = unitToGrams(v, weightUnit);
                          setProductDraft((c) => ({ ...c, maxWeightG: grams !== null && grams > 0 ? String(grams) : '' }));
                        };

                        return (
                          <div className="sm:col-span-2 rounded-[24px] border border-sky-200/60 bg-sky-50/50 p-5 sm:p-6">
                            {/* Encabezado + selector de unidad */}
                            <div className="mb-5 flex flex-col gap-4">
                              <div>
                                <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-sky-700">Venta por peso</p>
                                <p className="mt-0.5 text-[13px] font-medium text-neutral-500">
                                  Tus clientes eligen la cantidad que quieren pedir.
                                </p>
                              </div>
                              <div>
                                <p className="mb-2 text-sm font-semibold text-neutral-800" id="weight-unit-label">Configurar cantidades en</p>
                              <div role="group" aria-labelledby="weight-unit-label" className="grid grid-cols-2 gap-1 rounded-xl border border-sky-200 bg-white p-1 sm:w-fit">
                                {(['g', 'kg'] as const).map((unit) => (
                                  <button
                                    key={unit}
                                    type="button"
                                    onClick={() => setWeightUnit(unit)}
                                    aria-pressed={weightUnit === unit}
                                    aria-label={unit === 'g' ? 'Configurar en gramos' : 'Configurar en kilogramos'}
                                    className={`min-h-11 rounded-lg px-4 py-2 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/20 ${
                                      weightUnit === unit
                                        ? 'bg-sky-600 text-white shadow-md shadow-sky-600/30'
                                        : 'text-neutral-500 hover:text-sky-700'
                                    }`}
                                  >
                                      {unit === 'g' ? 'Gramos (g)' : 'Kilogramos (kg)'}
                                  </button>
                                ))}
                              </div>
                              </div>
                            </div>

                            {/* Vista previa de precios en vivo */}
                            {pricePerKg > 0 && exampleWeights.length > 0 && (
                              <div className="mb-5 rounded-2xl border border-sky-100 bg-white p-4">
                                <p className="text-sm font-semibold text-neutral-900">Así se calcula el precio</p>
                                <p className="mt-1 text-xs text-neutral-500">Precio por kilogramo: {formatCurrency(pricePerKg)}</p>
                                <div className="mt-3 grid grid-cols-3 gap-2">
                                  {exampleWeights.map((w) => (
                                    <div
                                      key={w}
                                      className="min-w-0 rounded-xl bg-slate-50 px-2 py-2.5 text-center"
                                    >
                                      <span className="block text-xs text-neutral-500">{formatWeight(w)}</span>
                                      <span className="mt-1 block text-sm font-bold tabular-nums text-neutral-950">{formatCurrency((pricePerKg * w) / 1000)}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Rango de peso */}
                            <div className="grid gap-4 sm:grid-cols-3">
                              <div className="space-y-1">
                                <WeightInputField
                                  key={`min-${weightUnit}`}
                                  label={`Mínimo (${weightUnit})`}
                                  value={weightToUnit(productDraft.minWeightG, weightUnit)}
                                  onChange={handleMinChange}
                                  placeholder={weightUnit === 'kg' ? '0.1' : '100'}
                                  inputMode="decimal"
                                />
                                <p className="text-[11px] leading-snug text-neutral-400">Lo menos que puede pedir.</p>
                              </div>
                              <div className="space-y-1">
                                <WeightInputField
                                  key={`max-${weightUnit}`}
                                  label={`Máximo (${weightUnit})`}
                                  value={weightToUnit(productDraft.maxWeightG, weightUnit)}
                                  onChange={handleMaxChange}
                                  placeholder={weightUnit === 'kg' ? '5' : '5000'}
                                  inputMode="decimal"
                                />
                                <p className="text-[11px] leading-snug text-neutral-400">El tope por pedido.</p>
                              </div>
                              <div className="space-y-1">
                                <WeightInputField
                                  key={`step-${weightUnit}`}
                                  label={`Incremento (${weightUnit})`}
                                  value={weightToUnit(productDraft.stepWeightG, weightUnit)}
                                  onChange={(v) => {
                                    const grams = unitToGrams(v, weightUnit);
                                    setProductDraft((c) => ({
                                      ...c,
                                      stepWeightG: grams !== null && grams > 0 ? String(grams) : '',
                                    }));
                                  }}
                                  placeholder={weightUnit === 'kg' ? '0.25' : '250'}
                                  inputMode="decimal"
                                />
                                <p className="text-[11px] leading-snug text-neutral-500">De cuánto en cuánto sube. Precisión mínima: 1 g.</p>
                              </div>
                            </div>

                            {/* Accesos rápidos editables */}
                            <div className="mt-6 rounded-2xl border border-sky-100 bg-white/70 p-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-sky-700">
                                    Accesos rápidos
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-neutral-400">
                                    Botones que tus clientes tocan para pedir rápido.
                                  </p>
                                </div>
                                {(
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setProductDraft((c) => {
                                        const min = Number(c.minWeightG) || 0;
                                        const max = Number(c.maxWeightG) || 0;
                                        return {
                                          ...c,
                                          weightPresets: DEFAULT_WEIGHT_PRESETS.filter(
                                            (p) => (min ? p >= min : true) && (max ? p <= max : true),
                                          ),
                                        };
                                      })
                                    }
                                    className="min-h-11 rounded-xl px-3 py-2 text-xs font-bold text-sky-700 transition hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/20"
                                  >
                                    Restablecer
                                  </button>
                                )}
                              </div>

                              {presets.length > 0 ? (
                                <div className="mt-3 grid max-h-52 grid-cols-2 gap-2 overflow-y-auto overscroll-contain min-[420px]:grid-cols-3" aria-label="Cantidades de acceso rápido">
                                  {presets.map((p) => (
                                    <span
                                      key={p}
                                      className="flex min-w-0 items-center justify-between overflow-hidden rounded-xl border border-neutral-200 bg-white pl-3.5 text-sm font-semibold tabular-nums text-neutral-800 shadow-sm transition hover:border-sky-200"
                                    >
                                      {formatWeight(p)}
                                      <button
                                        type="button"
                                        title={`Quitar ${formatWeight(p)}`}
                                        aria-label={`Quitar ${formatWeight(p)}`}
                                        onClick={() =>
                                          setProductDraft((c) => ({
                                            ...c,
                                            weightPresets: (c.weightPresets || []).filter((x) => x !== p),
                                          }))
                                        }
                                        className="flex h-11 w-11 shrink-0 items-center justify-center text-neutral-400 transition hover:bg-rose-50 hover:text-rose-600 active:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
                                      >
                                        <X className="h-4 w-4" strokeWidth={2} />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <p className="mt-3 rounded-xl border border-dashed border-neutral-200 bg-white px-4 py-3 text-[12px] text-neutral-400">
                                  Aún no hay accesos rápidos. Agrega los más comunes abajo.
                                </p>
                              )}

                              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                                <input
                                  value={presetInput}
                                  onChange={(e) => {
                                    const next = decimalInput(e.target.value);
                                    if (next === null) return;
                                    setPresetInput(next);
                                    if (presetInputError) setPresetInputError('');
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleAddPreset();
                                    }
                                  }}
                                  aria-label={`Agregar acceso rápido en ${weightUnit}`}
                                  placeholder={weightUnit === 'kg' ? 'Ej. 0.75 kg' : 'Ej. 750'}
                                  inputMode="decimal"
                                  className="block w-full min-w-0 rounded-[18px] border border-black/5 bg-neutral-100/50 px-5 py-3 text-base font-medium text-neutral-950 shadow-inner outline-none transition-all duration-300 placeholder:text-neutral-400 hover:bg-neutral-100/80 focus:border-sky-400 focus:bg-white focus:ring-4 focus:ring-sky-400/20 sm:min-w-0 sm:text-[15px]"
                                />
                                <button
                                  type="button"
                                  onClick={handleAddPreset}
                                  className="shrink-0 rounded-[18px] bg-sky-600 px-5 py-3 text-[13px] font-bold text-white shadow-lg shadow-sky-600/25 transition hover:bg-sky-700 active:scale-[0.98]"
                                >
                                  <Plus className="mr-1 inline-block h-4 w-4" />
                                  Agregar
                                </button>
                              </div>
                              {presetInputError ? (
                                <p className="mt-2 flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-700">
                                  <Info className="h-3.5 w-3.5 shrink-0" />
                                  {presetInputError}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        );
                      })()}

                      <div className="sm:col-span-2 mt-2">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                          <div className="flex-1 space-y-4">
                            {productImageValidationError ? (
                              <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
                                {productImageValidationError}
                              </p>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 transition-colors hover:bg-neutral-100">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-neutral-500 shadow-sm">
                                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                              </div>
                              <div className="min-w-[140px] flex-1">
                                <p className="text-sm font-bold text-neutral-900">Subir foto</p>
                                <p className="text-xs text-neutral-500">PNG o JPG. Recomendado 1:1.</p>
                              </div>
                              <input
                                ref={productImageInputRef}
                                type="file"
                                accept="image/*"
                                onChange={(event) => void handleProductImageFileChange(event)}
                                className="hidden"
                              />
                              <button
                                type="button"
                                onClick={() => productImageInputRef.current?.click()}
                                disabled={processingProductImage}
                                className="min-h-11 w-full shrink-0 rounded-xl bg-neutral-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-50 sm:w-auto"
                              >
                                {processingProductImage ? 'Cargando...' : 'Elegir foto'}
                              </button>
                            </div>

                          </div>

                          {productDraft.image.trim() && !productImageValidationError ? (
                            <div className="mt-4 w-full sm:mt-0 sm:w-44 sm:shrink-0">
                              <div className="relative aspect-square overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-100">
                                <div className="absolute inset-0 overflow-hidden" style={{ transform: `scale(${(productDraft.imageZoom || 100) / 100})` }}>
                                  <img src={productDraft.image} alt="Vista previa de la foto del producto" draggable={false} className="h-full w-full object-contain" style={{ objectPosition: productDraft.imagePosition || '50% 50%' }} />
                                </div>
                              </div>
                              <button type="button" onClick={() => setImageEditor({ position: productDraft.imagePosition || '50% 50%', zoom: productDraft.imageZoom || 100 })} className="mt-3 min-h-11 w-full rounded-xl border border-neutral-300 bg-white px-4 text-sm font-bold text-neutral-800 hover:bg-neutral-50">
                                Ajustar foto
                              </button>
                            </div>
                          ) : null}

                          {imageEditor ? (
                            <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="image-editor-title" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setImageEditor(null); } }}>
                              <div className="flex h-[100dvh] w-full flex-col overflow-y-auto bg-white sm:h-auto sm:max-h-[95dvh] sm:max-w-lg sm:rounded-3xl sm:shadow-2xl">
                                <div className="px-5 pb-3 pt-5 sm:px-6">
                                  <h2 id="image-editor-title" className="text-xl font-bold text-neutral-900">Ajustar foto</h2>
                                  <p className="mt-1 text-sm text-neutral-500">Arrastra la foto para acomodarla.</p>
                                </div>
                                <div className="flex min-h-0 flex-1 items-center justify-center px-5 py-2 sm:px-6">
                                  <div
                                    className="relative aspect-square w-full max-w-[min(100%,50dvh)] touch-none select-none overflow-hidden rounded-2xl bg-neutral-100"
                                    onPointerDown={(event) => {
                                      if (!event.isPrimary) return;
                                      event.currentTarget.setPointerCapture(event.pointerId);
                                      cropDragRef.current = { x: event.clientX, y: event.clientY, position: imageEditor.position };
                                    }}
                                    onPointerMove={(event) => {
                                      const drag = cropDragRef.current;
                                      if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                                      const rect = event.currentTarget.getBoundingClientRect();
                                      const [x, y] = drag.position.split(' ').map(parseFloat);
                                      setImageEditor((current) => current ? { ...current, position: `${Math.round(Math.max(0, Math.min(100, x + (event.clientX - drag.x) / rect.width * 100)))}% ${Math.round(Math.max(0, Math.min(100, y + (event.clientY - drag.y) / rect.height * 100)))}%` } : current);
                                    }}
                                    onPointerUp={() => { cropDragRef.current = null; }}
                                    onPointerCancel={() => { cropDragRef.current = null; }}
                                  >
                                    <div className="absolute inset-0 overflow-hidden" style={{ transform: `scale(${imageEditor.zoom / 100})` }}>
                                      <img src={productDraft.image} alt="Vista previa del encuadre" draggable={false} className="pointer-events-none h-full w-full object-contain" style={{ objectPosition: imageEditor.position }} />
                                    </div>
                                  </div>
                                </div>
                                <div className="space-y-4 px-5 pb-5 pt-3 sm:px-6 sm:pb-6" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
                                  <div className="flex items-center justify-between"><label htmlFor="product-image-zoom" className="text-sm font-bold text-neutral-800">Zoom <span className="ml-1 font-medium text-neutral-500">{imageEditor.zoom}%</span></label><button type="button" onClick={() => setImageEditor({ position: '50% 50%', zoom: 100 })} className="min-h-11 px-2 text-sm font-semibold text-red-600">Restablecer</button></div>
                                  <div className="flex items-center gap-3">
                                    <button type="button" aria-label="Reducir zoom" onClick={() => setImageEditor((current) => current ? { ...current, zoom: Math.max(30, current.zoom - 10) } : current)} className="h-11 w-11 shrink-0 rounded-xl border border-neutral-200 text-xl font-semibold">−</button>
                                    <input id="product-image-zoom" type="range" min="30" max="300" step="1" value={imageEditor.zoom} onChange={(event) => setImageEditor((current) => current ? { ...current, zoom: Number(event.target.value) } : current)} className="h-11 min-w-0 flex-1 accent-red-600" />
                                    <button type="button" aria-label="Aumentar zoom" onClick={() => setImageEditor((current) => current ? { ...current, zoom: Math.min(300, current.zoom + 10) } : current)} className="h-11 w-11 shrink-0 rounded-xl border border-neutral-200 text-xl font-semibold">+</button>
                                  </div>
                                  <div className="flex flex-wrap items-center justify-center gap-2">
                                    <span className="mr-1 text-sm text-neutral-500">Mover foto</span>
                                    {([['←', -5, 0, 'izquierda'], ['↑', 0, -5, 'arriba'], ['↓', 0, 5, 'abajo'], ['→', 5, 0, 'derecha']] as const).map(([icon, dx, dy, direction]) => (
                                      <button key={direction} type="button" aria-label={`Mover foto hacia ${direction}`} onClick={() => setImageEditor((current) => {
                                        if (!current) return current;
                                        const [x, y] = current.position.split(' ').map(parseFloat);
                                        return { ...current, position: `${Math.max(0, Math.min(100, x + dx))}% ${Math.max(0, Math.min(100, y + dy))}%` };
                                      })} className="h-11 w-11 rounded-xl border border-neutral-200 text-lg font-semibold text-neutral-700">{icon}</button>
                                    ))}
                                  </div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <button type="button" onClick={() => setImageEditor(null)} className="min-h-12 rounded-xl border border-neutral-300 font-bold text-neutral-700">Cancelar</button>
                                    <button type="button" onClick={() => { setProductDraft((current) => ({ ...current, imagePosition: imageEditor.position, imageZoom: imageEditor.zoom })); setImageEditor(null); }} className="min-h-12 rounded-xl bg-red-600 px-3 font-bold text-white hover:bg-red-700">Guardar encuadre</button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          ) : null}

                          {/* Extra images for non-restaurant products */}
                          {profile?.businessType && profile.businessType !== 'RESTAURANT' && (
                            <div className="mt-4 space-y-3 sm:col-span-2">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-neutral-800">Imágenes adicionales</span>
                                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-500">{Math.max(0, productDraft.images.length - 1)} extra</span>
                              </div>
                              <div className="flex flex-wrap gap-3">
                                {productDraft.images.slice(1).map((url, idx) => (
                                  <div key={idx} className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100 shadow-sm">
                                    <img src={url} alt="" className="h-full w-full object-cover" />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setProductDraft((curr) => ({
                                          ...curr,
                                          images: curr.images.filter((_, i) => i !== idx + 1),
                                        }))
                                      }
                                      aria-label={`Eliminar imagen adicional ${idx + 1}`}
                                      className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-bl-xl bg-black/65 text-xl text-white transition hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                                    >
                                      ×
                                    </button>
                                  </div>
                                ))}
                                <button
                                  type="button"
                                  onClick={() => productImageExtraInputRef.current?.click()}
                                  className="flex h-16 w-16 items-center justify-center rounded-xl border-2 border-dashed border-neutral-300 bg-neutral-50 text-lg text-neutral-400 transition hover:border-sky-400 hover:text-sky-600"
                                  title="Agregar otra imagen"
                                  aria-label="Agregar otra imagen"
                                >
                                  +
                                </button>
                                <input
                                  ref={productImageExtraInputRef}
                                  type="file"
                                  accept="image/*"
                                  onChange={(e) => void handleProductExtraImageFileChange(e)}
                                  className="hidden"
                                />
                              </div>
                              <p className="text-[11px] text-neutral-400">Puedes agregar hasta 5 imágenes. La primera será la principal.</p>
                            </div>
                          )}

                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 rounded-2xl border border-rose-100 bg-rose-50/50 p-4 transition-colors hover:bg-rose-50 sm:col-span-2 mt-2">
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                            <span className="text-xs font-black">+18</span>
                          </div>
                          <div>
                            <h4 className="text-sm font-bold text-rose-950">Restricción de Edad</h4>
                            <p className="mt-0.5 text-xs font-medium text-rose-700/80">
                              {profile?.businessType === 'RESTAURANT' ? 'Activa si contiene alcohol.' : 'Activa si es para adultos.'}
                            </p>
                          </div>
                        </div>
                        <Toggle
                          checked={productDraft.isAdultOnly}
                          label="Activar restricción de edad"
                          onClick={() => setProductDraft((curr) => ({ ...curr, isAdultOnly: !curr.isAdultOnly }))}
                          tone="red"
                        />
                      </div>

                    </div>
                  </div>
                </section>

                {/* 3. Personalizaciones */}
                <section>
                  <div className="mb-3 flex flex-col gap-3 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold text-neutral-500 ring-1 ring-neutral-200">3</span>
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold tracking-tight text-neutral-900">{profile?.businessType === 'RESTAURANT' ? 'Extras y modificadores' : 'Variantes del producto'}</h4>
                        <p className="mt-0.5 text-xs leading-4 text-neutral-500">Añade opciones para que tus clientes personalicen su pedido.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProductDraft((current) => ({
                          ...current,
                          optionGroups: [
                            ...(current.optionGroups || []),
                            {
                              name: '',
                              minSelection: 0,
                              maxSelection: 1,
                              options: [{ name: '', price: 0 }]
                            }
                          ]
                        }));
                      }}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-sky-200 bg-white px-4 py-2.5 text-sm font-semibold text-sky-800 shadow-sm transition hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-500/20 min-[420px]:w-auto"
                    >
                      <Plus className="h-4 w-4" strokeWidth={2.5} />
                      Añadir grupo
                    </button>
                  </div>

                  {(!productDraft.optionGroups || productDraft.optionGroups.length === 0) ? (
                    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-neutral-300 bg-white px-5 py-8 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-neutral-100 text-neutral-500">
                        <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" /></svg>
                      </div>
                      <h5 className="mt-3 text-sm font-semibold text-neutral-900">Sin opciones adicionales</h5>
                      <p className="mt-1.5 max-w-sm text-[13px] leading-5 text-neutral-500">
                        {profile?.businessType === 'RESTAURANT' ? 'Añade tamaños, sabores o ingredientes extra.' : 'Añade talla, color o material.'}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {productDraft.optionGroups.map((group, groupIdx) => (
                        <div key={groupIdx} className="relative overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">
                          <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-4 py-3.5">
                            <h5 className="text-sm font-semibold text-neutral-800">Grupo de opciones {groupIdx + 1}</h5>
                            <button
                              type="button"
                              onClick={() => {
                                setProductDraft((current) => {
                                  const nextGroups = [...(current.optionGroups || [])];
                                  nextGroups.splice(groupIdx, 1);
                                  return { ...current, optionGroups: nextGroups };
                                });
                              }}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white text-neutral-500 shadow-sm ring-1 ring-black/5 transition hover:bg-rose-50 hover:text-rose-600"
                              aria-label={`Eliminar grupo ${groupIdx + 1}`}
                              title="Eliminar grupo"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="p-5">
                            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-12">
                              <div className="sm:col-span-6 min-w-0">
                                <label className="grid gap-1.5 text-xs font-bold text-neutral-800">
                                  <span>Nombre (Ej: Elige tu salsa)</span>
                                  <input
                                    type="text"
                                    required
                                    value={group.name}
                                    onChange={(e) => {
                                      setProductDraft((current) => {
                                        const nextGroups = [...(current.optionGroups || [])];
                                        if (nextGroups[groupIdx]) {
                                          nextGroups[groupIdx] = { ...nextGroups[groupIdx], name: e.target.value };
                                        }
                                        return { ...current, optionGroups: nextGroups };
                                      });
                                    }}
                                    placeholder="Nombre del grupo..."
                                    className="w-full rounded-xl border border-sky-100/60 bg-sky-50/30 px-4 py-2.5 text-sm font-medium text-neutral-900 outline-none transition hover:bg-sky-50/60 focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-400/20"
                                  />
                                </label>
                              </div>
                              <div className="sm:col-span-3 min-w-0">
                                <label className="grid gap-1.5 text-xs font-bold text-neutral-800">
                                  <span>Mínimo</span>
                                  <EditableNumberInput
                                    integer
                                    min={0}
                                    value={group.minSelection}
                                    onCommit={(v) => {
                                      setProductDraft((current) => {
                                        const nextGroups = [...(current.optionGroups || [])];
                                        if (nextGroups[groupIdx]) {
                                          nextGroups[groupIdx] = {
                                            ...nextGroups[groupIdx],
                                            minSelection: v,
                                          };
                                        }
                                        return { ...current, optionGroups: nextGroups };
                                      });
                                    }}
                                    className="w-full rounded-xl border border-sky-100/60 bg-sky-50/30 px-4 py-2.5 text-center text-sm font-medium text-neutral-900 outline-none transition hover:bg-sky-50/60 focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-400/20"
                                  />
                                </label>
                              </div>
                              <div className="sm:col-span-3 min-w-0">
                                <label className="grid gap-1.5 text-xs font-bold text-neutral-800">
                                  <span>Máximo</span>
                                  <EditableNumberInput
                                    integer
                                    min={1}
                                    value={group.maxSelection}
                                    onCommit={(v) => {
                                      setProductDraft((current) => {
                                        const nextGroups = [...(current.optionGroups || [])];
                                        if (nextGroups[groupIdx]) {
                                          nextGroups[groupIdx] = {
                                            ...nextGroups[groupIdx],
                                            maxSelection: v,
                                          };
                                        }
                                        return { ...current, optionGroups: nextGroups };
                                      });
                                    }}
                                    className="w-full rounded-xl border border-sky-100/60 bg-sky-50/30 px-4 py-2.5 text-center text-sm font-medium text-neutral-900 outline-none transition hover:bg-sky-50/60 focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-400/20"
                                  />
                                </label>
                              </div>
                            </div>

                            <div className="mt-5 rounded-2xl bg-sky-50/30 p-4 ring-1 ring-sky-100/60">
                              <div className="mb-3 flex items-center justify-between">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-sky-800">Elementos elegibles</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProductDraft((current) => {
                                      const nextGroups = [...(current.optionGroups || [])];
                                      if (nextGroups[groupIdx]) {
                                        nextGroups[groupIdx].options = [
                                          ...nextGroups[groupIdx].options,
                                          { name: '', price: 0 }
                                        ];
                                      }
                                      return { ...current, optionGroups: nextGroups };
                                    });
                                  }}
                                  className="flex items-center gap-1 text-xs font-bold text-sky-600 transition hover:text-sky-800"
                                >
                                  + Añadir Opción
                                </button>
                              </div>

                              <div className="space-y-2">
                                {group.options.map((opt, optIdx) => (
                                  <div key={optIdx} className="group/opt flex items-center gap-2">
                                    <input
                                      type="text"
                                      required
                                      aria-label={`Nombre de la opción ${optIdx + 1}`}
                                      value={opt.name}
                                      onChange={(e) => {
                                        setProductDraft((current) => {
                                          const nextGroups = [...(current.optionGroups || [])];
                                          if (nextGroups[groupIdx]?.options[optIdx]) {
                                            nextGroups[groupIdx].options[optIdx].name = e.target.value;
                                          }
                                          return { ...current, optionGroups: nextGroups };
                                        });
                                      }}
                                      placeholder={profile?.businessType === 'RESTAURANT' ? 'Ej: Extra Queso...' : 'Ej: Color Rojo...'}
                                      className="flex-1 rounded-xl border border-sky-100/50 bg-white px-3 py-2 text-sm font-medium text-neutral-900 shadow-[0_2px_8px_rgba(14,165,233,0.04)] outline-none transition hover:border-sky-200 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
                                    />
                                    <div className="relative w-28 shrink-0">
                                      <span className="absolute left-3 top-2.5 text-xs font-bold text-sky-400">$</span>
                                      <EditableNumberInput
                                        ariaLabel={`Precio adicional de la opción ${optIdx + 1}`}
                                        min={0}
                                        step="any"
                                        value={opt.price}
                                        onCommit={(v) => {
                                          setProductDraft((current) => {
                                            const nextGroups = [...(current.optionGroups || [])];
                                            if (nextGroups[groupIdx]?.options[optIdx]) {
                                              nextGroups[groupIdx].options[optIdx].price = v;
                                            }
                                            return { ...current, optionGroups: nextGroups };
                                          });
                                        }}
                                        placeholder="0.00"
                                        className="w-full rounded-xl border border-sky-100/50 bg-white pl-6 pr-3 py-2 text-right text-sm font-medium text-neutral-900 shadow-[0_2px_8px_rgba(14,165,233,0.04)] outline-none transition hover:border-sky-200 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
                                      />
                                    </div>
                                    {group.options.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setProductDraft((current) => {
                                            const nextGroups = [...(current.optionGroups || [])];
                                            if (nextGroups[groupIdx]) {
                                              nextGroups[groupIdx].options.splice(optIdx, 1);
                                            }
                                            return { ...current, optionGroups: nextGroups };
                                          });
                                        }}
                                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-neutral-500 shadow-sm ring-1 ring-black/5 transition active:scale-90 hover:bg-rose-50 hover:text-rose-600 sm:opacity-0 sm:group-hover/opt:opacity-100"
                                        aria-label={`Eliminar opción ${opt.name || optIdx + 1}`}
                                      >
                                        <X className="h-4 w-4" />
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="wl-pm-footer relative shrink-0" style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}>
              <div className="wl-pm-actions">
                <button
                  type="button"
                  onClick={() => setIsProductModalOpen(false)}
                  className="wl-pm-cancel"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void submitProductNow()}
                  disabled={creatingProduct || savingProductChanges || processingProductImage || !canSubmitProduct}
                  className="wl-pm-submit"
                >
                  <span>
                    {productDraft.id
                      ? savingProductChanges
                        ? 'Guardando...'
                        : 'Guardar cambios'
                      : creatingProduct
                        ? 'Creando...'
                        : 'Publicar producto'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {isImportModalOpen ? (
        <div className="wl-import-overlay fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:px-4 sm:py-6">
          <div role="dialog" aria-modal="true" aria-labelledby="import-menu-title" className={`wl-import-dialog relative flex w-full max-w-[900px] flex-col overflow-hidden${importResult ? ' wl-import-dialog--result' : ''}`}>

            <div className="wl-import-header relative shrink-0 px-5 py-4 sm:px-7">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 sm:gap-4">
                  <div className="wl-import-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
                    <svg className="h-6 w-6 sm:h-7 sm:w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>
                  </div>
                  <div className="min-w-0">
                    <h3 id="import-menu-title" className="text-lg font-bold tracking-tight sm:text-xl">Importar menú</h3>
                    <p className="wl-import-subtitle mt-0.5 text-[13px] sm:text-sm">
                      Pega una tabla de Excel o Sheets y crea todos los productos de una vez.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsImportModalOpen(false);
                    setImportResult(null);
                    setImportText('');
                  }}
                  className="wl-import-close inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                  aria-label="Cerrar importación"
                >
                  <X className="h-5 w-5" strokeWidth={2} />
                </button>
              </div>
            </div>

            <div className="wl-import-body relative min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
              {importResult ? (
                <div className="wl-import-result mx-auto max-w-[420px] py-2 text-center">
                  <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ring-4 ${importResult.created > 0 ? 'bg-emerald-50 text-emerald-500 ring-emerald-50/50' : 'bg-amber-50 text-amber-500 ring-amber-50/50'}`}>
                    {importResult.created > 0 && importResult.skipped === 0 ? (
                      <Check className="h-7 w-7" strokeWidth={2.5} />
                    ) : (
                      <Info className="h-7 w-7" />
                    )}
                  </div>
                  <h3 role="status" className="mb-2 text-lg font-bold tracking-tight text-neutral-900">
                    {importResult.created > 0 ? `Se importaron ${importResult.created} producto${importResult.created === 1 ? '' : 's'}` : 'Ningún producto importado'}
                  </h3>
                  {importResult.skipped > 0 ? (
                    <p className="mb-5 text-[15px] leading-relaxed text-neutral-500">
                      {importResult.skipped} fila{importResult.skipped === 1 ? '' : 's'} con errores fueron omitid{importResult.skipped === 1 ? 'a' : 'as'}.
                    </p>
                  ) : (
                    <p className="mb-5 text-[15px] leading-relaxed text-neutral-500">
                      Ya aparecen en tu menú público.
                    </p>
                  )}

                  {importResult.errors.length > 0 ? (
                    <div className="mb-6 max-h-48 overflow-y-auto rounded-2xl border border-rose-100 bg-rose-50/60 p-3 text-left">
                      <p className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wide text-rose-600">Detalle de errores</p>
                      {importResult.errors.map((error, index) => (
                        <p key={index} className="px-1 py-1 text-[13px] leading-5 text-neutral-700">
                          <span className="font-bold text-rose-700">Fila {error.index + 1}</span>
                          <span className="text-neutral-500"> · {error.name}</span>
                          <span className="text-rose-600"> — {error.message}</span>
                        </p>
                      ))}
                    </div>
                  ) : null}

                  <div className="wl-import-result-actions">
                    <button
                      type="button"
                      onClick={() => {
                        setImportResult(null);
                        setImportText('');
                        setImportHasHeader(false);
                      }}
                      className="wl-import-secondary min-h-11 px-4 py-3 text-sm font-bold"
                    >
                      Importar otra lista
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsImportModalOpen(false)}
                      className="wl-import-primary min-h-11 px-4 py-3 text-sm font-bold"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <details className="mb-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-700">
                      <summary className="cursor-pointer font-bold text-neutral-900">¿Tu menú tiene opciones? Usa estas instrucciones para IA</summary>
                      <p className="mt-2 leading-5">Incluye salsas, extras o variantes solo en los productos que correspondan. Usa tabulaciones y deja vacía la columna cuando no haya opciones.</p>
                      <p className="mt-2 break-words rounded-xl bg-white p-3 font-mono text-xs leading-5">Salsa [1-1]: Verde ($0) | Roja ($0); Extras [0-2]: Queso ($15) | Tocino ($20)</p>
                      <button type="button" onClick={async () => {
                        try { await navigator.clipboard.writeText(IMPORT_AI_PROMPT); setImportPromptCopied(true); }
                        catch { setImportPromptCopied(false); }
                      }} className="mt-3 min-h-11 rounded-xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800">{importPromptCopied ? 'Instrucciones copiadas' : 'Copiar instrucciones para IA'}</button>
                      <p className="mt-2 text-xs text-neutral-500">Si no puedes copiar automáticamente, selecciona el texto de abajo.</p>
                      <p className="mt-2 select-all text-xs leading-5 text-neutral-600">{IMPORT_AI_PROMPT}</p>
                    </details>
                    <label className="grid gap-2">
                      <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-neutral-600">Pega aquí tus filas</span>
                      <textarea
                        value={importText}
                        onChange={(event) => setImportText(event.target.value)}
                        rows={6}
                        placeholder={'nombre,precio,categoría,tipo,descripción\nTacos al pastor,45,Tacos,pieza,Tres tortillas con pastor y piña\nHamburguesa doble,90,Burgers,pieza,Pan artesanal con doble carne'}
                        className="w-full rounded-[18px] border border-black/5 bg-white px-5 py-4 text-[15px] font-medium text-neutral-950 shadow-inner outline-none transition-all placeholder:text-neutral-400 focus:border-red-600 focus:ring-4 focus:ring-red-600/15"
                      />
                    </label>
                    <p className="mt-2 text-[13px] leading-6 text-neutral-500">
                      Se detecta automáticamente el separador (coma, punto y coma o tabulación) y los encabezados. Sin encabezados, el orden por defecto es: Nombre, Precio, Categoría, Tipo de venta, Descripción, Precio especial e Imagen.
                    </p>
                  </div>

                  {importDataRows.length > 0 ? (
                    <>
                      <div className="mt-5 rounded-[28px] border border-neutral-200 bg-white/80 p-5 shadow-sm ring-1 ring-neutral-100/50">
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                          <p className="text-sm font-bold text-neutral-900">Mapeo de columnas</p>
                          <label className="flex cursor-pointer select-none items-center gap-2 text-[13px] font-semibold text-neutral-700">
                            <input
                              type="checkbox"
                              checked={importHasHeader}
                              onChange={(event) => setImportHasHeader(event.target.checked)}
                              className="h-4 w-4 accent-red-700"
                            />
                            Primera fila es encabezado
                          </label>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                          {IMPORT_FIELD_ORDER.map((field) => (
                            <label key={field} className="grid gap-1.5">
                              <span className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">{IMPORT_FIELD_LABELS[field]}</span>
                              <select
                                value={importColumnMap[field] ?? ''}
                                onChange={(event) =>
                                  setImportColumnMap((current) => ({
                                    ...current,
                                    [field]: event.target.value === '' ? undefined : Number(event.target.value),
                                  }))
                                }
                                className="w-full rounded-xl border border-black/5 bg-neutral-50 px-3 py-2.5 text-sm font-semibold text-neutral-800 outline-none transition focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                              >
                                <option value="">— Sin usar —</option>
                                {Array.from({ length: importColumnCount }, (_, index) => (
                                  <option key={index} value={index}>
                                    {String.fromCharCode(65 + index)}{importHeaderRow[index] ? ` · ${importHeaderRow[index]}` : ''}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ))}
                          <label className="grid gap-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">Categoría por defecto</span>
                            <select
                              value={importDefaultCategoryId}
                              onChange={(event) => setImportDefaultCategoryId(event.target.value)}
                              className="w-full rounded-xl border border-black/5 bg-neutral-50 px-3 py-2.5 text-sm font-semibold text-neutral-800 outline-none transition focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                            >
                              <option value="">— Sin usar —</option>
                              {categories.map((category) => (
                                <option key={category.id} value={category.id}>{category.name}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <label className="mt-4 flex cursor-pointer select-none items-center gap-2 text-[13px] font-semibold text-neutral-700">
                          <input
                            type="checkbox"
                            checked={importCreateMissingCategories}
                            onChange={(event) => setImportCreateMissingCategories(event.target.checked)}
                            className="h-4 w-4 accent-red-700"
                          />
                          Crear automáticamente las categorías que falten
                        </label>
                      </div>

                      <div className="mt-5 rounded-[28px] border border-neutral-200 bg-white/70 p-4 shadow-sm">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-bold text-neutral-900">Vista previa</p>
                          <p className="text-[13px] font-semibold">
                            <span className="text-emerald-600">{importValidCount} listo{importValidCount === 1 ? '' : 's'}</span>
                            <span className="text-neutral-500"> · {importPreview.filter((row) => row.optionGroups.length > 0).length} con opciones · {importPreview.reduce((total, row) => total + row.optionGroups.length, 0)} grupos</span>
                            {importErrorCount > 0 ? (
                              <>
                                <span className="text-neutral-300"> · </span>
                                <span className="text-rose-600">{importErrorCount} con errores</span>
                              </>
                            ) : null}
                          </p>
                        </div>
                        {importErrorCount > 0 && <p className="mb-3 text-xs leading-5 text-amber-700">Las filas con errores no se importarán. Corrígelas antes de continuar si quieres incluirlas.</p>}
                        {importValidCount > 200 && <p className="mb-3 text-xs font-semibold text-rose-700">El máximo es de 200 productos por importación. Divide la lista antes de continuar.</p>}
                        <div className="max-h-72 overflow-auto rounded-2xl border border-black/5">
                          <table className="w-full text-left text-sm">
                            <thead className="sticky top-0 bg-neutral-50 text-[11px] font-bold uppercase tracking-wide text-neutral-500">
                              <tr>
                                <th className="px-3 py-2">Nombre</th>
                                 <th className="px-3 py-2">Precio</th>
                                 <th className="px-3 py-2">Venta</th>
                                <th className="px-3 py-2">Categoría</th>
                                <th className="px-3 py-2">Estado</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-black/5 bg-white">
                              {importPreview.map((row) => (
                                <tr key={row.rowIndex} className="align-top">
                                  <td className="px-3 py-2 font-medium text-neutral-900">
                                    {row.name || '—'}
                                    {row.optionGroups.length > 0 && <details className="mt-1 text-xs font-normal text-neutral-600"><summary className="cursor-pointer font-semibold text-red-700">Ver {row.optionGroups.length} grupo{row.optionGroups.length === 1 ? '' : 's'}</summary>
                                      {row.optionGroups.map((group, index) => <div key={index} className="mt-2 min-w-40"><p className="font-bold">{group.name} · {group.minSelection ? `Mín. ${group.minSelection}` : 'Opcional'} · Máx. {group.maxSelection}</p><p className="mt-1 leading-5">{group.options.map((option) => `${option.name} (${formatCurrency(option.price)})`).join(' · ')}</p></div>)}
                                    </details>}
                                  </td>
                                  <td className="px-3 py-2 text-neutral-700">{row.price !== null ? formatCurrency(row.price) : '—'}</td>
                                  <td className="px-3 py-2 text-neutral-700">{row.sellBy === 'WEIGHT' ? 'Por kg' : 'Por pieza'}</td>
                                  <td className="px-3 py-2 text-neutral-700">
                                    {row.willCreateCategory ? (
                                      <span className="font-semibold text-amber-600">{row.categoryLabel} (nueva)</span>
                                    ) : (
                                      row.categoryLabel || '—'
                                    )}
                                  </td>
                                  <td className="px-3 py-2">
                                    {row.isValid ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">Listo</span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 rounded-xl bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700">Fila {row.rowIndex + (importHasHeader ? 2 : 1)}: {row.errors.join(' · ')}</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </>
                  ) : null}
                </>
              )}
            </div>

            {!importResult && <div className="wl-import-footer relative shrink-0 px-5 py-4 sm:px-7">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsImportModalOpen(false);
                    setImportResult(null);
                    setImportText('');
                  }}
                  className="wl-import-secondary min-h-11 px-5 py-3 text-sm font-bold"
                >
                  Cancelar
                </button>
                {!importResult ? (
                  <button
                    type="button"
                    onClick={() => void handleImportSubmit()}
                    disabled={importingProducts || importValidCount === 0 || importValidCount > 200}
                    className="wl-import-primary min-h-11 flex-1 px-6 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                  >
                    {importingProducts
                      ? 'Importando...'
                      : `Importar ${importValidCount} producto${importValidCount === 1 ? '' : 's'}`}
                  </button>
                ) : null}
              </div>
            </div>}
          </div>
        </div>
      ) : null}
      {isLogoModalOpen ? (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 sm:items-center sm:px-4 sm:py-5"
          onClick={() => { setIsLogoModalOpen(false); setLogoValidationError(''); setLogoPreviewError(false); }}>
          <div className="flex max-h-[92dvh] w-full max-w-[680px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-[0_28px_90px_rgba(15,15,15,0.34)] sm:rounded-[28px]"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 justify-center bg-white pt-2.5 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-12 rounded-full bg-neutral-300" />
            </div>
            <div className="flex shrink-0 items-center gap-3 border-b border-black/5 px-5 py-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-neutral-100">
                {logoDraft.trim() && !logoPreviewError ? (
                  <img src={logoDraft} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="text-base font-bold text-neutral-400">{buildRestaurantInitials(storeDraft.name || profile?.name || 'Tu tienda')}</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-lg font-bold tracking-tight text-neutral-950">
                  Logo del restaurante
                </h3>
                <p className="truncate text-[13px] text-neutral-500">Se muestra en tu tienda y tus comandas</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsLogoModalOpen(false);
                  setLogoValidationError('');
                  setLogoPreviewError(false);
                }}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition active:scale-90 hover:bg-neutral-200 hover:text-neutral-700"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" strokeWidth={2.5} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5" style={{ WebkitOverflowScrolling: 'touch' }}>
              <div className="flex items-center justify-center rounded-[24px] border border-black/5 bg-neutral-50 p-6">
                {logoDraft.trim() && !logoPreviewError ? (
                  <div className="flex h-32 w-32 items-center justify-center overflow-hidden rounded-[28px] border-4 border-white bg-white shadow-[0_10px_24px_rgba(15,15,15,0.14)]">
                    <img
                      src={logoDraft}
                      alt="Vista previa del logo"
                      className="h-full w-full object-cover"
                      onLoad={() => setLogoPreviewError(false)}
                      onError={() => setLogoPreviewError(true)}
                    />
                  </div>
                ) : (
                  <div className="flex h-32 w-32 items-center justify-center rounded-[28px] border-4 border-white bg-[linear-gradient(135deg,#fcd34d_0%,#f97316_100%)] text-3xl font-semibold text-white shadow-[0_10px_24px_rgba(15,15,15,0.14)]">
                    {logoDraft.trim() ? '!' : buildRestaurantInitials(storeDraft.name || profile?.name || 'Tu tienda')}
                  </div>
                )}
              </div>

              <div className="mt-4 grid gap-4">
                <Field
                  label="URL del logo"
                  value={logoDraft}
                  onChange={(value) => {
                    setLogoDraft(value);
                    setLogoValidationError('');
                    setLogoPreviewError(false);
                  }}
                  placeholder="https://..."
                />

                {logoValidationError ? (
                  <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                    {logoValidationError}
                  </p>
                ) : null}

                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(event) => void handleLogoFileChange(event)}
                  className="hidden"
                />
                <div>
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    disabled={processingLogo}
                    className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-neutral-950 px-5 py-3.5 text-sm font-bold text-white transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                    {processingLogo ? 'Procesando imagen...' : 'Subir desde tu equipo'}
                  </button>
                  <p className="mt-2 text-center text-xs text-neutral-400">PNG o JPG · cuadrada se ve mejor en todos los tamaños</p>
                </div>
              </div>
            </div>

            <div className="shrink-0 border-t border-black/5 bg-white/90 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsLogoModalOpen(false);
                    setLogoValidationError('');
                    setLogoPreviewError(false);
                  }}
                  className="min-h-[52px] flex-1 rounded-full border border-black/10 px-5 py-3.5 text-sm font-bold text-neutral-600 transition active:scale-[0.98] hover:bg-neutral-100"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void saveLogo()}
                  disabled={savingLogo || processingLogo || Boolean(getImageValidationMessage(logoDraft.trim(), 'logo'))}
                  className="min-h-[52px] flex-1 rounded-full bg-neutral-950 px-5 py-3.5 text-sm font-bold text-white transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingLogo ? 'Guardando...' : 'Guardar logo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {isCoverImageModalOpen ? (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 sm:items-center sm:px-4 sm:py-5"
          onClick={() => { setIsCoverImageModalOpen(false); setCoverImageValidationError(''); setCoverImagePreviewError(false); }}>
          <div className="flex max-h-[92dvh] w-full max-w-[680px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-[0_28px_90px_rgba(15,15,15,0.34)] sm:rounded-[28px]"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 justify-center bg-white pt-2.5 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-12 rounded-full bg-neutral-300" />
            </div>
            <div className="flex shrink-0 items-center gap-3 border-b border-black/5 px-5 py-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-neutral-100 text-neutral-400">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-lg font-bold tracking-tight text-neutral-950">
                  Portada de la tienda
                </h3>
                <p className="truncate text-[13px] text-neutral-500">La imagen grande arriba de tu menú</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsCoverImageModalOpen(false);
                  setCoverImageValidationError('');
                  setCoverImagePreviewError(false);
                }}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition active:scale-90 hover:bg-neutral-200 hover:text-neutral-700"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" strokeWidth={2.5} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5" style={{ WebkitOverflowScrolling: 'touch' }}>
              <div className="overflow-hidden rounded-[24px] border border-black/5 bg-neutral-50">
                {coverImageDraft.trim() && !coverImagePreviewError ? (
                  <img
                    src={coverImageDraft}
                    alt="Vista previa de la portada"
                    className="h-44 w-full object-cover"
                    onLoad={() => setCoverImagePreviewError(false)}
                    onError={() => setCoverImagePreviewError(true)}
                  />
                ) : (
                  <div className="flex h-44 items-center justify-center bg-[linear-gradient(135deg,#fcd34d_0%,#f97316_100%)] px-6 text-center text-sm font-medium text-white/90">
                    {coverImageDraft.trim() ? 'No se pudo mostrar esa imagen' : 'Tu portada se verá aquí'}
                  </div>
                )}
              </div>

              <div className="mt-4 grid gap-4">
                <Field
                  label="URL de la portada"
                  value={coverImageDraft}
                  onChange={(value) => {
                    setCoverImageDraft(value);
                    setCoverImageValidationError('');
                    setCoverImagePreviewError(false);
                  }}
                  placeholder="https://..."
                />

                {coverImageValidationError ? (
                  <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                    {coverImageValidationError}
                  </p>
                ) : null}

                <input
                  ref={coverImageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(event) => void handleCoverImageFileChange(event)}
                  className="hidden"
                />
                <div>
                  <button
                    type="button"
                    onClick={() => coverImageInputRef.current?.click()}
                    disabled={processingCoverImage}
                    className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-neutral-950 px-5 py-3.5 text-sm font-bold text-white transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                    {processingCoverImage ? 'Procesando imagen...' : 'Subir desde tu equipo'}
                  </button>
                  <p className="mt-2 text-center text-xs text-neutral-400">Horizontal y liviana se ve mejor en web y móvil</p>
                </div>
              </div>
            </div>

            <div className="shrink-0 border-t border-black/5 bg-white/90 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsCoverImageModalOpen(false);
                    setCoverImageValidationError('');
                    setCoverImagePreviewError(false);
                  }}
                  className="min-h-[52px] flex-1 rounded-full border border-black/10 px-5 py-3.5 text-sm font-bold text-neutral-600 transition active:scale-[0.98] hover:bg-neutral-100"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void saveCoverImage()}
                  disabled={
                    savingCoverImage ||
                    processingCoverImage ||
                    Boolean(getImageValidationMessage(coverImageDraft.trim(), 'cover'))
                  }
                  className="min-h-[52px] flex-1 rounded-full bg-neutral-950 px-5 py-3.5 text-sm font-bold text-white transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingCoverImage ? 'Guardando...' : 'Guardar portada'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {!isRestaurantSession ? (
        <div className="wl-restaurant-login">
          <div className="wl-restaurant-login-inner">
            <header className="wl-restaurant-login-brand">
              <img className="wl-login-logo-light" src={redWordmark.src} alt="WingsLab" />
              <img className="wl-login-logo-dark" src={whiteWordmark.src} alt="" aria-hidden="true" />
              <p><span aria-hidden="true" />Panel del restaurante<span aria-hidden="true" /></p>
            </header>
            <section className="wl-restaurant-login-card" aria-labelledby="restaurant-login-title">
              <div className="wl-restaurant-login-heading">
                <span className="wl-restaurant-login-icon"><Store aria-hidden="true" /></span>
                <div><h1 id="restaurant-login-title">Acceso al restaurante</h1><p>Gestiona pedidos, menú y operación de tu negocio.</p></div>
              </div>
              <form
                className="wl-restaurant-login-form"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  if (verifyingCode) return;
                  void loginWithPassword();
                }}
              >
                <Field
                  variant="app"
                  id="login-telefono"
                  label="Teléfono"
                  value={phone}
                  onChange={(value) => {
                    // Solo dígitos y 10 posiciones: si llega un número con prefijo (+52…),
                    // se conservan los últimos 10, igual que normaliza el backend.
                    setPhone(value.replace(/\D/g, '').slice(-10));
                    if (error) setError('');
                  }}
                  placeholder="Teléfono"
                  autoComplete="tel"
                  inputMode="numeric"
                  icon={<Phone className="h-[19px] w-[19px]" />}
                  disabled={verifyingCode}
                  error={telefonoError || undefined}
                />
                <Field
                  variant="app"
                  id="login-contrasena"
                  label="Contraseña"
                  value={password}
                  onChange={(value) => {
                    setPassword(value);
                    if (error) setError('');
                  }}
                  placeholder="Contraseña"
                  type="password"
                  autoComplete="current-password"
                  icon={<Lock className="h-[19px] w-[19px]" />}
                  disabled={verifyingCode}
                  error={contrasenaError || undefined}
                />

                <button
                  type="submit"
                  disabled={verifyingCode || !puedeEnviar}
                  aria-busy={verifyingCode}
                  className="wl-restaurant-login-submit"
                >
                  {verifyingCode ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Iniciando sesión…
                    </>
                  ) : (
                    <>Iniciar sesión <ArrowRight aria-hidden="true" /></>
                  )}
                </button>

                {authMessage ? (
                  <p
                    role="status"
                    className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
                  >
                    {authMessage}
                  </p>
                ) : null}
                {error ? (
                  <p
                    role="alert"
                    className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                  >
                    {error}
                  </p>
                ) : null}

                <p className="wl-restaurant-login-notice">
                  <Lock aria-hidden="true" />
                  <span>Acceso exclusivo para el equipo de WingsLab.</span>
                </p>
              </form>
            </section>
          </div>
        </div>
      ) : (
        <div className="min-h-[100dvh] bg-white">
            <header className="wl-admin-section-heading wl-admin-topbar">
              <div className="wl-admin-topbar-leading">
                  <button
                    type="button"
                    onClick={() => setIsMobileNavOpen(true)}
                    className={`relative inline-flex h-11 w-11 items-center justify-center rounded-2xl border transition hover:bg-neutral-100 lg:hidden ${
                      activeSection !== 'orders' && activeOrders.length > 0
                        ? 'border-sky-200 bg-sky-50 text-sky-700 animate-heartbeat'
                        : 'border-black/10 bg-white text-neutral-800'
                    }`}
                    aria-label="Abrir menú"
                    aria-expanded={isMobileNavOpen}
                    aria-controls="wl-mobile-navigation"
                  >
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 7h16M4 12h16M4 17h16" />
                    </svg>
                    {activeSection !== 'orders' && activeOrders.length > 0 && (
                      <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-sky-600 text-[10px] font-black text-white ring-2 ring-white shadow-sm">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75"></span>
                        <span className="relative z-10">{activeOrders.length}</span>
                      </span>
                    )}
                  </button>
              </div>
              <div className="wl-admin-topbar-brand">
                <img className="wl-admin-logo-light w-28 max-w-full" src={redWordmark.src} alt="WingsLab" />
                <img className="wl-admin-logo-dark w-28 max-w-full" src={whiteWordmark.src} alt="" aria-hidden="true" />
                <span className="wl-admin-topbar-module" aria-hidden="true">{navigationItems.find(item => item.key === activeSection)?.label}</span>
              </div>
            </header>
          <div className={`wl-admin-layout flex min-h-[100dvh] w-full flex-col bg-transparent lg:flex-row ${sidebarCollapsed ? 'wl-admin-layout--collapsed' : ''}`}>
            <aside className="wl-admin-sidebar fixed left-0 top-[5rem] hidden h-[calc(100dvh-5rem)] w-[260px] border-r border-black/5 bg-white lg:flex lg:flex-col">
              <div className="flex-1 overflow-y-auto px-4 pb-6 pt-4">
                <div className="wl-admin-sidebar-top">
                <div className="wl-admin-business">
                  <p className="wl-admin-business-name">Panel de gestión</p>
                  <p className="wl-admin-business-status"><span className={isBusinessOpen && isWithinHours && !isBusinessPaused ? 'is-open' : ''} aria-hidden="true" />{operationalStatusLabel}</p>
                </div>
                <button type="button" className="wl-admin-sidebar-toggle" onClick={toggleSidebar} aria-label={sidebarCollapsed ? 'Expandir menú lateral' : 'Contraer menú lateral'} aria-expanded={!sidebarCollapsed} title={sidebarCollapsed ? 'Expandir menú lateral' : 'Contraer menú lateral'}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d={sidebarCollapsed ? 'm13 9 3 3-3 3' : 'm16 9-3 3 3 3'}/></svg></button>
                </div>

                <nav className="wl-admin-nav mt-6 grid gap-2" aria-label="Navegación del restaurante">
                  {navigationItems.map((item) => {
                    const showOrderWarning = item.key === 'orders' && activeSection !== 'orders' && activeOrders.length > 0;
                    return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setActiveSection(item.key)}
                      aria-label={item.label}
                      title={sidebarCollapsed ? item.label : undefined}
                      aria-current={activeSection === item.key ? 'page' : undefined}
                      className="wl-admin-nav-item"
                    >
                      <RestaurantNavIcon kind={item.key} />
                      <span className="flex-1">{item.label}</span>
                      {showOrderWarning && <span className="wl-admin-nav-count" aria-label={`${activeOrders.length} pedidos activos`}>{activeOrders.length}</span>}
                    </button>
                  );
                  })}
                </nav>
              </div>

              <div className="wl-admin-sidebar-footer mt-auto border-t border-black/5 px-4 py-5">
                <div className="grid gap-2">
                  <ThemeToggle darkMode={darkMode} onToggle={toggleDarkMode} compact={sidebarCollapsed} />

                  <button
                    type="button"
                    aria-label="Cerrar sesión"
                    title={sidebarCollapsed ? 'Cerrar sesión' : undefined}
                    onClick={() => {
                      const isBusinessOpen = profile?.isAcceptingOrders ?? false;
                      if (isBusinessOpen) {
                        setLogoutCloseError('');
                        setShowLogoutWarningModal(true);
                      } else {
                        void remoteLogout('Sesion cerrada. Regresaste al login.');
                      }
                    }}
                    className="wl-admin-logout-button"
                  >
                    <span className="wl-admin-logout-icon" aria-hidden="true"><LogOut /></span>
                    <span className="wl-admin-logout-copy"><strong>Cerrar sesión</strong><small>Salir de tu cuenta</small></span>
                  </button>
                </div>
              </div>
            </aside>

            <div className="wl-admin-main flex-1 bg-white lg:ml-[260px] min-w-0">
              <div className="p-3 min-[420px]:p-4 md:p-6 max-w-full overflow-hidden">
                {orderSyncError ? (
                  <div role="alert" className="mb-5 flex flex-col gap-2 rounded-[24px] border border-amber-200 bg-amber-50 p-4 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm font-semibold">{orderSyncError}</p>
                    <button
                      type="button"
                      onClick={() => void refreshOrders()}
                      disabled={refreshingOrders || !sessionUser}
                      className="shrink-0 rounded-full bg-neutral-950 px-4 py-2 text-xs font-bold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Consultar de nuevo
                    </button>
                  </div>
                ) : null}

                                {activeSection === 'dashboard' && profileLoadState === 'loading' ? (
                  <div role="status" className="flex min-h-64 flex-col items-center justify-center rounded-[32px] border border-black/5 bg-white px-6 py-16 text-center shadow-[0_10px_30px_rgba(15,15,15,0.04)]">
                    <SaDelLoader size="md" label="Consultando el estado del restaurante..." />
                  </div>
                ) : activeSection === 'dashboard' && profileLoadState === 'error' ? (
                  <div role="alert" className="rounded-[32px] border border-rose-100 bg-white px-6 py-10 text-center shadow-[0_10px_30px_rgba(15,15,15,0.04)]">
                    <p className="text-base font-semibold text-neutral-900">No se pudo consultar el estado del restaurante</p>
                    <p className="mt-2 text-sm text-neutral-600">{error || 'No hay datos actuales para mostrar.'}</p>
                    <button
                      type="button"
                      onClick={() => void loadDashboard()}
                      disabled={loading || !sessionUser}
                      className="mt-5 rounded-full bg-neutral-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Reintentar
                    </button>
                  </div>
                ) : activeSection === 'dashboard' && profileLoadState === 'ready' && profile ? (
                  <DashboardSection
                    apiBase={apiBase}
                    token={token}
                    orders={operationalOrders}
                    profile={profile}
                    products={products}

                    kitchenClockNow={kitchenClockNow}
                    isPrintingTicket={isPrintingTicket}
                    unreadMessagesMap={unreadMessagesMap}
                    updatingOperationalStatus={updatingOperationalStatus}
                    isBusinessOpen={isBusinessOpen}
                    isBusinessPaused={isBusinessPaused}
                    isWithinHours={isWithinHours}
                    operationalStatusLabel={operationalStatusLabel}
                    restaurantName={restaurantName}
                    onTogglePause={() => void togglePauseStatus()}
                    onRefreshOrders={async () => {
                      // Do not reconcile against a GET that began before the assignment.
                      await ordersLoadFlightRef.current?.catch(() => false);
                      await ordersRequestFlightRef.current?.catch(() => undefined);
                      return loadOrdersOnly();
                    }}
                    onGenerateAssignmentQr={generateAssignmentQr}
                    qrBusy={Boolean(activeActionKey)}
                    uncertainAssignments={uncertainAssignments}
                    setUncertainAssignments={setUncertainAssignments}
                    onToggleOperational={() => void toggleOperationalStatus()}
                    onSelectOrderForTicket={(order: OrderItem) => { setActiveSection('orders'); setSelectedOrderForTicket(order); }}
                    onSelectOrderForEtaExtension={setSelectedOrderForEtaExtension}
                    onSetActiveTicketTab={(tab: string) => setActiveTicketTab(tab as 'comanda' | 'chat')}
                    onPrintTicket={handlePrintTicket}
                    onPushToast={(type, title, message) => pushToast(type, title, message ?? '')}
                    formatCurrency={formatCurrency}
                    formatDate={formatDate}
                    getPreparationRemainingMs={getPreparationRemainingMs}
                    isPreparationTimeUrgent={isPreparationTimeUrgent}
                    getRestaurantCollectionAmount={getRestaurantCollectionAmount}
                  />
                ) : null}

                {activeSection === 'campaigns' ? <CampaignsSection apiBase={apiBase} token={token} /> : null}
                {activeSection === 'menu-content' ? <MenuContentSection apiBase={apiBase} token={token} /> : null}
                {activeSection === 'customers' ? <CustomersSection apiBase={apiBase} token={token} /> : null}
                {activeSection === 'loyalty' ? <LoyaltySection apiBase={apiBase} token={token} /> : null}
                {activeSection === 'inperson' ? <InPersonSalesSection apiBase={apiBase} token={token} /> : null}
                {activeSection === 'support' ? <SupportSection apiBase={apiBase} token={token} /> : null}
                {activeSection === 'drivers' ? (
                  <div className="wl-settings">
                    <SectionHeader title="Repartidores" icon={<Bike />} />
                    <div className="wl-settings-main">
                      <div className="wl-settings-content wl-drivers-content">
                        <DriverAccounts apiBase={apiBase} token={token} />
                      </div>
                    </div>
                  </div>
                ) : null}



                {activeSection === 'orders' ? <OrdersSection activeActionKey={activeActionKey} apiBase={apiBase} driverArrivedOrders={driverArrivedOrders} driverContactOpen={driverContactOpen} hasCarriedOverActiveOrders={hasCarriedOverActiveOrders} kitchenClockNow={kitchenClockNow} lastFailedAction={lastFailedAction} loading={loading} openAcceptOrderPrompt={openAcceptOrderPrompt} orderModalId={orderModalId} orderSearchTerm={orderSearchTerm} orderSyncError={orderSyncError} ordersFulfillment={ordersFulfillment} ordersPeriod={ordersPeriod} ordersQuickFilter={ordersQuickFilter} ordersSearch={ordersSearch} periodOrders={periodOrders} profile={profile} profileLoadState={profileLoadState} pushToast={pushToast} refreshOrders={refreshOrders} refreshingOrders={refreshingOrders} retryLastFailedAction={retryLastFailedAction} runOrderAction={runOrderAction} selectedStatus={selectedStatus} sessionUser={sessionUser} setActiveQrCodeData={setActiveQrCodeData} setActiveTicketTab={setActiveTicketTab} setDriverContactOpen={setDriverContactOpen} setEmergencyConfirmed={setEmergencyConfirmed} setEmergencyDeliveryOrderId={setEmergencyDeliveryOrderId} setEmergencyReason={setEmergencyReason} setHandoverPromptOrderId={setHandoverPromptOrderId} selectedOrderForTicket={selectedOrderForTicket} activeTicketTab={activeTicketTab}
                  onPrintTicket={handlePrintTicket} isPrintingTicket={isPrintingTicket} captureSessionGuard={captureSessionGuard}
                  uncertainAssignments={uncertainAssignments} setUncertainAssignments={setUncertainAssignments} onGenerateAssignmentQr={generateAssignmentQr}
                  onRefreshAssignmentOrders={async () => {
                    const isSessionCurrent = captureSessionGuard();
                    if (!isSessionCurrent()) return false;
                    await ordersLoadFlightRef.current?.catch(() => false);
                    if (!isSessionCurrent()) return false;
                    await ordersRequestFlightRef.current?.catch(() => undefined);
                    if (!isSessionCurrent()) return false;
                    return loadOrdersOnly();
                  }}
                  renderTicketChat={(selectedOrderForTicket: OrderItem) => (
                   <div
                    className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50"
                  >
                    {/* Encabezado del Chat */}
                    <div className="bg-white border-b border-neutral-200/80 px-4 py-3 flex items-center justify-between shrink-0 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <div className="flex items-center gap-2">
                        <span className="relative flex h-2 w-2">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                        </span>
                        <p className="text-xs font-bold uppercase tracking-wider text-neutral-600">
                          Chat con el Comensal
                        </p>
                      </div>
                      <span className="text-[10px] bg-neutral-100 border border-neutral-200 text-neutral-500 font-semibold px-2 py-0.5 rounded-full shadow-sm">
                        Canal Directo
                      </span>
                    </div>

                    {/* Lista de Mensajes */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-36 max-h-[42dvh] flex flex-col">
                      {loadingChat ? (
                        <div className="flex flex-col items-center justify-center flex-1 py-12 space-y-3">
                          <SaDelLoader size="sm" label="Cargando conversación..." />
                        </div>
                      ) : chatMessages.length === 0 ? (
                        <div className="flex flex-col items-center justify-center flex-1 py-12 px-6 text-center space-y-4">
                          <div className="h-16 w-16 bg-neutral-200/40 rounded-full flex items-center justify-center text-neutral-400 border border-neutral-200/30">
                            <MessageCircle className="h-8 w-8 text-neutral-400" />
                          </div>
                          <div>
                            <p className="text-sm font-bold text-neutral-700">Sin mensajes en esta orden</p>
                            <p className="mt-1.5 text-xs text-neutral-500 leading-relaxed">
                              Utiliza este canal directo para avisarle al cliente si algún platillo se agotó, si hay retrasos o para confirmar cualquier especificación de su pedido.
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {chatMessages.map((msg, idx) => {
                            const isMe = msg.senderRole === 'RESTAURANT';
                            const dateStr = msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

                            return (
                              <div key={msg.id || idx} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                                <div className="flex items-center gap-1.5 mb-1 px-1">
                                  <span className="text-[10px] font-bold text-neutral-400">
                                    {isMe ? `Tú (${businessTypeLabel(profile?.businessType)})` : msg.senderName || 'Comensal'}
                                  </span>
                                  <span className="text-[9px] text-neutral-400">•</span>
                                  <span className="text-[9px] text-neutral-400 font-medium">{dateStr}</span>
                                </div>
                                <div
                                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm font-semibold shadow-sm leading-relaxed ${
                                    isMe
                                      ? 'bg-emerald-600 text-white rounded-tr-none'
                                      : 'bg-white text-neutral-800 border border-neutral-200/60 rounded-tl-none'
                                  }`}
                                >
                                  {msg.content}
                                </div>
                              </div>
                            );
                          })}
                          <div ref={chatEndRef} />
                        </div>
                      )}
                    </div>

                    {/* Barra de Entrada del Chat */}
                    {['CONFIRMED', 'PREPARING', 'READY', 'IN_TRANSIT'].includes(selectedOrderForTicket.status) ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void sendChatMessage(selectedOrderForTicket.id);
                        }}
                        className="p-3 bg-white border-t border-neutral-200/80 flex items-center gap-2 shrink-0 shadow-[0_-1px_3px_rgba(0,0,0,0.02)]"
                      >
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder="Escribe un mensaje al comensal..."
                          disabled={sendingChatMessage}
                          className="min-w-0 flex-1 bg-neutral-50 border border-neutral-200 hover:border-neutral-300 focus:border-emerald-500 focus:bg-white text-sm font-semibold rounded-full px-4 py-2.5 outline-none transition disabled:opacity-70"
                        />
                        <button
                          type="submit" aria-label="Enviar mensaje"
                          disabled={!chatInput.trim() || sendingChatMessage}
                          className="h-10 w-10 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-full flex items-center justify-center transition disabled:opacity-50 disabled:scale-100 shadow-sm shrink-0"
                        >
                          {sendingChatMessage ? (
                            <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                          ) : (
                            <svg className="h-5 w-5 rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                            </svg>
                          )}
                        </button>
                      </form>
                    ) : (
                      <div className="p-4 bg-neutral-50 border-t border-neutral-200/80 shrink-0 text-center">
                        <div className="inline-flex items-center justify-center gap-2 bg-neutral-100 border border-neutral-200 text-neutral-500 text-xs font-semibold px-4 py-3 rounded-xl w-full shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]">
                          <svg className="w-4 h-4 opacity-70" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                          </svg>
                          Chat bloqueado en este estado del pedido
                        </div>
                      </div>
                    )}
                  </div>
)} onCancelOrder={(order: OrderItem) => { setCancelReason(''); setCancelConfirmOrder(order); }} setOrdersFulfillment={setOrdersFulfillment} setOrdersPeriod={setOrdersPeriod} setOrdersQuickFilter={setOrdersQuickFilter} setOrdersSearch={setOrdersSearch} setPickupConfirmAttemptsLeft={setPickupConfirmAttemptsLeft} setPickupConfirmError={setPickupConfirmError} setPickupConfirmOrderId={setPickupConfirmOrderId} setPickupConfirmPinInput={setPickupConfirmPinInput} setSelectedOrderForEtaExtension={setSelectedOrderForEtaExtension} setSelectedOrderForTicket={setSelectedOrderForTicket} setSelectedStatus={setSelectedStatus} setUnassignConfirmOrderId={setUnassignConfirmOrderId} supportAliadoNamesByOrder={supportAliadoNamesByOrder} supportCountdownNow={supportCountdownNow} supportNotifyByOrder={supportNotifyByOrder} token={token} unreadMessagesMap={unreadMessagesMap} visibleOrders={visibleOrders} /> : null}

                {activeSection === 'store' && loading ? (
                  <div className="flex flex-col items-center justify-center rounded-[32px] border border-black/5 bg-white px-6 py-20 text-center shadow-[0_10px_30px_rgba(15,15,15,0.04)]">
                    <SaDelLoader size="md" label="Cargando tu tienda..." />
                  </div>
                ) : null}

                {activeSection === 'store' && profile ? (
                    <div className={`wl-menu-manager w-full ${isSelectionMode ? 'pb-32' : ''}`}>
                      <header className="wl-orders-heading wl-menu-heading">
                        <div className="wl-orders-heading-copy">
                          <span className="wl-orders-heading-icon"><Store aria-hidden="true" /></span>
                          <div><h1>Menú WingsLab</h1><p>Organiza tus productos y categorías.</p></div>
                        </div>
                        <button type="button" className="wl-menu-preview-button" onClick={() => setShowMenuPreview(true)} aria-label="Abrir vista previa del menú como cliente"><Store aria-hidden="true" />Vista previa del menú</button>
                      </header>

                      <div className="wl-menu-summary" aria-label="Resumen del menú cargado">
                        <div className="wl-menu-stat is-categories">
                          <div className="wl-menu-stat-head"><span>Categorías</span><span className="wl-menu-stat-icon" aria-hidden="true"><Layers /></span></div>
                          <strong>{categories.length}</strong>
                        </div>
                        <div className="wl-menu-stat is-products">
                          <div className="wl-menu-stat-head"><span>Productos</span><span className="wl-menu-stat-icon" aria-hidden="true"><Package /></span></div>
                          <strong>{products.length}</strong>
                        </div>
                        <div className="wl-menu-stat is-available">
                          <div className="wl-menu-stat-head"><span>Disponibles</span><span className="wl-menu-stat-icon" aria-hidden="true"><Check /></span></div>
                          <strong>{products.filter(product => product.isAvailable).length}</strong>
                        </div>
                        <div className="wl-menu-stat is-soldout">
                          <div className="wl-menu-stat-head"><span>Agotados</span><span className="wl-menu-stat-icon" aria-hidden="true"><AlertTriangle /></span></div>
                          <strong>{products.filter(product => !product.isAvailable).length}</strong>
                        </div>
                      </div>

                      <section className="wl-menu-appearance" aria-labelledby="wl-menu-appearance-title">
                        <div className="wl-menu-appearance-copy">
                          <span className="wl-menu-appearance-icon" aria-hidden="true"><LayoutGrid /></span>
                          <div>
                            <h2 id="wl-menu-appearance-title">Vista de productos</h2>
                            <p>Elige cómo ven tus productos.</p>
                          </div>
                        </div>
                        <div className="wl-menu-layout-options" role="radiogroup" aria-labelledby="wl-menu-appearance-title">
                          {([
                            { value: 'cards' as const, label: 'Tarjetas', description: 'Fotos grandes y compra rápida.' },
                            { value: 'list' as const, label: 'Lista compacta', description: 'Más productos a la vista.' },
                          ]).map((option) => {
                            const selected = menuLayout === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                aria-label={`${option.label}: ${option.description}`}
                                disabled={savingMenuLayout !== null}
                                onClick={() => void saveMenuLayout(option.value)}
                                className={`wl-menu-layout-option ${selected ? 'is-selected' : ''}`}
                              >
                                <span className={`wl-menu-layout-thumb is-${option.value}`} aria-hidden="true">
                                  {option.value === 'cards' ? <><i /><i /><i /><i /></> : <><i /><i /><i /></>}
                                </span>
                                <span className="wl-menu-layout-copy">
                                  <strong>{option.label}{selected && savingMenuLayout === option.value ? '…' : ''}</strong>
                                  <small>{option.description}</small>
                                </span>
                                <span className="wl-menu-layout-check" aria-hidden="true">{selected ? <Check /> : null}</span>
                              </button>
                            );
                          })}
                        </div>
                      </section>

                      <div className="wl-menu-manager-toolbar">
                        <div className="relative min-w-0 flex-1 sm:max-w-md">
                          <svg className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 10a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                          <input
                            type="search"
                            enterKeyHint="search"
                            autoComplete="off"
                            aria-label="Buscar productos en el menú"
                            value={storeSearchQuery}
                            onChange={(event) => setStoreSearchQuery(event.target.value)}
                            placeholder="Buscar productos"
                            className="h-12 w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-11 pr-10 text-base font-medium text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-500/15 sm:text-sm"
                          />
                          {storeSearchQuery ? (
                            <button
                              type="button"
                              onClick={() => setStoreSearchQuery('')}
                              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-neutral-400 transition active:scale-90 hover:bg-neutral-200 hover:text-neutral-700"
                              aria-label="Limpiar búsqueda"
                            >
                              <X className="h-4 w-4" strokeWidth={2.5} />
                            </button>
                          ) : null}
                        </div>
                        <button type="button" onClick={openImportModal} className="wl-menu-import-action" title="Importa tu menú desde Excel o Sheets">
                          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                          Importar menú
                        </button>
                        <div className="flex max-w-full min-w-0 sm:justify-end">
                          {isSelectionMode ? (
                            <button
                              type="button"
                              onClick={exitSelectionMode}
                              className="min-h-11 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-100 sm:w-auto"
                            >
                              Salir de selección
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={enterSelectionMode}
                              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-50 hover:text-neutral-900 sm:w-auto"
                            >
                              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>
                              Seleccionar varios
                            </button>
                          )}
                        </div>
                      </div>

                      <section aria-label="Categorías del menú" className="wl-menu-manager-categories min-w-0">
                        <div className="wl-category-section-head">
                          <div className="wl-category-section-title">
                            <span className="wl-category-section-icon" aria-hidden="true"><Layers /></span>
                            <div>
                              <h2>Categorías del menú</h2>
                              <p>{storeCategories.length} {storeCategories.length === 1 ? 'categoría' : 'categorías'} · Edita, ordena y agrega</p>
                            </div>
                          </div>
                          {!categoryOrderDraft && categories.length > 1 && (
                            <button type="button" onClick={() => setCategoryOrderDraft([...categories])} className="wl-category-order-button">
                              <ArrowUpDown aria-hidden="true" /> Ordenar
                            </button>
                          )}
                        </div>
                        {categoryOrderDraft ? (
                          <div className="px-4 sm:px-5">
                            <p className="mb-3 text-sm leading-5 text-neutral-600">Usa las flechas para elegir el orden en que tus clientes verán las categorías.</p>
                            <ol className="max-h-[50dvh] space-y-2 overflow-y-auto overscroll-contain" aria-label="Orden de categorías">
                              {categoryOrderDraft.map((category, index) => (
                                <li key={category.id} className="flex min-w-0 items-center gap-3 rounded-2xl border border-neutral-200 bg-neutral-50 p-2">
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-xs font-bold tabular-nums text-neutral-500 ring-1 ring-neutral-200">{index + 1}</span>
                                  <span className="min-w-0 flex-1 break-words text-sm font-semibold text-neutral-900">{category.name}</span>
                                  <div className="flex shrink-0 gap-1">
                                    <button type="button" disabled={index === 0 || savingCategoryOrder} onClick={() => moveCategoryInDraft(index, -1)} aria-label={`Subir ${category.name}`} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-lg font-bold text-neutral-700 ring-1 ring-neutral-200 transition hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-30">↑</button>
                                    <button type="button" disabled={index === categoryOrderDraft.length - 1 || savingCategoryOrder} onClick={() => moveCategoryInDraft(index, 1)} aria-label={`Bajar ${category.name}`} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-lg font-bold text-neutral-700 ring-1 ring-neutral-200 transition hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-30">↓</button>
                                  </div>
                                </li>
                              ))}
                            </ol>
                            <div className="mt-4 flex gap-2">
                              <button type="button" disabled={savingCategoryOrder} onClick={() => setCategoryOrderDraft(null)} className="min-h-12 flex-1 rounded-xl border border-neutral-200 bg-white px-4 text-sm font-bold text-neutral-700 disabled:opacity-50">Cancelar</button>
                              <button type="button" disabled={savingCategoryOrder} onClick={() => void saveCategoryOrder()} className="min-h-12 flex-[1.4] rounded-xl bg-sky-700 px-4 text-sm font-bold text-white shadow-sm transition hover:bg-sky-800 disabled:opacity-50">{savingCategoryOrder ? 'Guardando…' : 'Guardar orden'}</button>
                            </div>
                          </div>
                        ) : (
                        <CategoryScroller>
                          <div className="wl-category-list flex min-w-max items-center gap-2 px-4 sm:px-5">
                            {storeCategories.map((category) => {
                              const productCount = category.products.length;
                              const cannotDelete = productCount > 0;

                              return (
                                <div
                                  key={category.id}
                                  className="wl-category-chip"
                                >
                                  <span className="wl-category-name" title={category.name}>{category.name}</span>
                                  <span
                                    className="wl-category-count"
                                    title={`${productCount} ${productCount === 1 ? 'producto' : 'productos'}`}
                                    aria-label={`${productCount} ${productCount === 1 ? 'producto' : 'productos'}`}
                                  >
                                    {productCount}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => openCategoryEditor(category)}
                                    disabled={Boolean(activeActionKey) || savingCategoryOrder}
                                    className="wl-category-action"
                                    aria-label={`Editar categoría ${category.name}`}
                                    title={`Editar categoría ${category.name}`}
                                  >
                                    <Pencil className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                                  </button>
                                  {!cannotDelete && <button
                                    type="button"
                                    onClick={() =>
                                      void deleteCategory(category.id, category.name, productCount)
                                    }
                                    disabled={Boolean(activeActionKey)}
                                    className="wl-category-action wl-category-action--delete"
                                    aria-label={`Eliminar categoría ${category.name}`}
                                    title={`Eliminar categoría ${category.name}`}
                                  >
                                    <Trash2 className="h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
                                  </button>}
                                </div>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => setIsCategoryModalOpen(true)}
                              className="wl-category-add"
                            >
                              <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                              Agregar categoría
                            </button>
                          </div>
                        </CategoryScroller>
                        )}
                      </section>

                        <div className="w-full space-y-4 sm:space-y-6">
                          {filteredStoreCategories.length === 0 ? (
                            <div className="overflow-hidden -mx-3 min-[420px]:-mx-4 rounded-none border-x-0 border-y border-sky-100/60 bg-white/80 shadow-[0_10px_30px_rgba(15,15,15,0.04)] sm:mx-0 sm:rounded-[28px] sm:border">
                              <EmptyState text={storeSearchQuery.trim() ? 'No hay resultados para tu busqueda.' : 'Aun no tienes productos. Agrega el primero o importa tu menu.'} />
                            </div>
                          ) : (
                            filteredStoreCategories.map((category) => (
                                <section key={category.id} className="wl-menu-manager-category overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm sm:rounded-[20px]">
                                <div className="flex flex-col gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <h3 className="min-w-0 flex-1 truncate text-base font-extrabold tracking-tight text-neutral-950">{category.name}</h3>
                                    <span className="inline-flex shrink-0 items-center rounded-lg bg-white px-2.5 py-1 text-xs font-medium text-neutral-600 ring-1 ring-neutral-200">
                                      {category.products.length} producto{category.products.length === 1 ? '' : 's'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => openProductModal(category.id)}
                                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-neutral-950 px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-neutral-800 active:scale-[0.97]"
                                    >
                                      <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                                      Agregar producto
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void deleteCategory(category.id, category.name, category.products.length)}
                                      disabled={Boolean(activeActionKey) || category.products.length > 0}
                                      title={category.products.length > 0 ? 'Primero elimina o mueve sus productos.' : `Eliminar categoria ${category.name}`}
                                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-2 text-[12px] font-semibold text-neutral-700 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:border-black/5 disabled:bg-neutral-100 disabled:text-neutral-400"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                                      {activeActionKey === `category:${category.id}:delete` ? 'Eliminando...' : 'Eliminar'}
                                    </button>
                                  </div>
                                </div>
                                <div className="wl-menu-manager-products">
                                  {category.products.length === 0 ? (
                                    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center sm:flex-row sm:justify-between sm:px-5 sm:text-left">
                                      <div className="min-w-0">
                                        <p className="text-[13px] font-semibold text-neutral-700">
                                          Esta categoria no tiene productos aun.
                                        </p>
                                        <p className="mt-0.5 text-[12px] text-neutral-400">
                                          Agrega el primero para publicarlo en tu menu.
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => openProductModal(category.id)}
                                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-neutral-950 px-4 py-2 text-[12px] font-bold text-white transition hover:bg-neutral-800 active:scale-[0.97]"
                                      >
                                        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                                        Agregar producto
                                      </button>
                                    </div>
                                  ) : (
                                    category.products.map((product) => {
                                      const hasDiscount = product.discountPrice != null && product.discountPrice > 0 && product.discountPrice < product.price;
                                      const discountPercent = hasDiscount && product.price > 0
                                        ? Math.round((1 - product.discountPrice! / product.price) * 100)
                                        : 0;
                                      return (
                                      <div
                                        key={product.id}
                                        className={`wl-menu-manager-product flex flex-col gap-3 px-4 py-3.5 transition hover:bg-neutral-50 ${selectedProductIds.has(product.id) ? 'bg-sky-50/60' : ''} ${hasDiscount ? 'is-offer' : ''} sm:flex-row sm:items-center sm:gap-4`}
                                      >
                                        <div className="flex min-w-0 flex-1 items-start gap-3">
                                        {isSelectionMode ? (
                                          <button
                                            type="button"
                                            onClick={() => toggleProductSelection(product.id)}
                                            className={`mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition ${selectedProductIds.has(product.id) ? 'border-sky-700 bg-sky-700 text-white' : 'border-neutral-300 bg-white text-transparent hover:border-sky-500'}`}
                                            aria-label={selectedProductIds.has(product.id) ? `Quitar ${product.name} de la selección` : `Seleccionar ${product.name}`}
                                          >
                                            <Check className="h-4 w-4" strokeWidth={3} />
                                          </button>
                                        ) : null}
                                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100">
                                          {product.image ? (
                                            <img src={product.image} alt={product.name} className="h-full w-full object-cover" loading="lazy" />
                                          ) : (
                                            <div className="flex h-full w-full items-center justify-center text-lg font-bold text-neutral-300">{product.name.charAt(0).toUpperCase()}</div>
                                          )}
                                        </div>
                                        <div className="min-w-0 flex-1 py-0.5">
                                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                            <p className="min-w-0 truncate text-[15px] font-semibold leading-5 text-neutral-950">{product.name}</p>
                                            {hasDiscount ? (
                                              <span className="wl-product-offer-badge">
                                                <Tag aria-hidden="true" />
                                                Oferta
                                                {discountPercent > 0 ? <strong>-{discountPercent}%</strong> : null}
                                              </span>
                                            ) : null}
                                            {product.promoType === 'MULTI_BUY' && product.promoBuyQuantity != null && product.promoPayQuantity != null && product.promoBuyQuantity > 0 && product.promoPayQuantity > 0 ? (
                                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                                                {product.promoBuyQuantity} x {product.promoPayQuantity}
                                              </span>
                                            ) : null}
                                          </div>
                                          {product.description ? (
                                            <p className="mt-1 line-clamp-2 text-[13px] leading-5 text-neutral-500">{product.description}</p>
                                          ) : null}
                                        </div>
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-3 min-[420px]:flex-nowrap sm:w-auto sm:justify-start sm:gap-4">
                                          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                                            <span className={`shrink-0 text-[15px] font-bold ${hasDiscount ? 'text-[#bb0a0e]' : 'text-neutral-950'}`}>{formatCurrency(hasDiscount ? product.discountPrice! : product.price)}</span>
                                            {hasDiscount ? (
                                              <del className="shrink-0 text-[12px] font-medium text-neutral-400" title="Precio anterior">{formatCurrency(product.price)}</del>
                                            ) : null}
                                            <span className={`text-xs font-medium ${product.isAvailable ? 'text-emerald-700' : 'text-neutral-500'}`}>{product.isAvailable ? 'Disponible' : 'Agotado'}</span>
                                            <Toggle
                                              checked={product.isAvailable}
                                              label={`${product.isAvailable ? 'Marcar agotado' : 'Marcar disponible'}: ${product.name}`}
                                              onClick={() => void toggleProductAvailability(product)}
                                              disabled={activeAvailabilityProductId === product.id}
                                              tone="emerald"
                                            />
                                          </div>
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => openEditProductModal(product)}
                                              className="wl-product-action wl-product-action--edit"
                                              aria-label={`Editar ${product.name}`}
                                              title={`Editar ${product.name}`}
                                            >
                                              <Pencil className="h-4 w-4" strokeWidth={1.9} />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => openDeleteProductModal(product)}
                                              className="wl-product-action wl-product-action--delete"
                                              aria-label={`Eliminar ${product.name}`}
                                              title={`Eliminar ${product.name}`}
                                            >
                                              <Trash2 className="h-4 w-4" strokeWidth={1.9} />
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                      );
                                    })
                                  )}
                                </div>
                              </section>
                            ))
                          )}
                        </div>

                      {isSelectionMode ? (
                        <div className="fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[70] px-4">
                          <div className="wl-menu-bulk-bar mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-2 rounded-2xl border border-neutral-200 bg-white px-3 py-3 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                            <span className="mx-1 text-[13px] font-bold text-neutral-900">
                              {selectedProductCount === 0 ? 'Nada seleccionado' : `${selectedProductCount} seleccionado${selectedProductCount === 1 ? '' : 's'}`}
                            </span>
                            <div className="mx-1 h-5 w-px bg-black/10" />
                            <button
                              type="button"
                              onClick={() => void handleBulkAvailability(true)}
                              disabled={bulkActionLoading || selectedProductCount === 0}
                              className="min-h-11 rounded-xl border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                            >
                              Disponible
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleBulkAvailability(false)}
                              disabled={bulkActionLoading || selectedProductCount === 0}
                              className="min-h-11 rounded-xl border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                            >
                              Agotado
                            </button>
                            <select
                              value={bulkCategoryTargetId}
                              aria-label="Mover productos seleccionados a otra categoría"
                              onChange={(event) => void handleBulkMoveCategory(event.target.value)}
                              disabled={bulkActionLoading || selectedProductCount === 0}
                              className="min-h-11 rounded-xl border border-neutral-300 bg-white px-3 text-[13px] font-semibold text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                            >
                              <option value="">Mover a categoría...</option>
                              {categories.map((category) => (
                                <option key={category.id} value={category.id}>{category.name}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setIsBulkDeleteModalOpen(true)}
                              disabled={bulkActionLoading || selectedProductCount === 0}
                              className="min-h-11 rounded-xl border border-red-200 bg-white px-3 text-[13px] font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900 dark:bg-zinc-800 dark:text-red-300"
                            >
                              Eliminar
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {isBulkDeleteModalOpen ? (
                        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/55 px-4 py-4 sm:items-center sm:py-5">
                          <div className="w-full max-w-[520px] rounded-[28px] bg-white p-5 shadow-[0_28px_90px_rgba(15,15,15,0.34)] sm:p-6">
                            <div>
                              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-rose-500">Eliminar productos</p>
                              <h3 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-neutral-950">
                                Eliminar {selectedProductCount} producto{selectedProductCount === 1 ? '' : 's'}?
                              </h3>
                              <p className="mt-3 text-sm leading-6 text-neutral-600">
                                Se eliminaran de tu menu publicado y de la tienda del cliente. Esta accion no se puede deshacer.
                              </p>
                            </div>
                            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                              <button
                                type="button"
                                onClick={() => setIsBulkDeleteModalOpen(false)}
                                disabled={bulkActionLoading}
                                className="rounded-full border border-black/10 px-5 py-3 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleBulkDelete()}
                                disabled={bulkActionLoading}
                                className="rounded-full bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {bulkActionLoading ? 'Eliminando...' : 'Eliminar ahora'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}

                {showMenuPreview ? (
                  <div
                    className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm animate-fade-in"
                    onClick={() => setShowMenuPreview(false)}
                  >
                      <div className="relative flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                        {/* Resplandor ambiental con el color elegido */}
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
                          <div className="h-[440px] w-[440px] rounded-full opacity-20 blur-3xl" style={{ backgroundColor: '#F20D12' }} />
                        </div>
                      <button
                        onClick={() => setShowMenuPreview(false)}
                        className="absolute -top-12 right-0 sm:right-auto sm:-top-12 sm:left-1/2 sm:-translate-x-1/2 flex items-center gap-1.5 rounded-full bg-white/90 px-4 py-2 text-sm font-semibold text-neutral-700 shadow-lg hover:bg-white hover:text-neutral-900 transition-all z-10"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        Cerrar vista previa
                      </button>
                      <div className="relative mx-auto h-[min(760px,calc(100dvh-72px))] min-h-[560px] w-full max-w-[360px] overflow-hidden rounded-[44px] bg-neutral-900 p-3 shadow-2xl ring-1 ring-white/10">
                        <div className="absolute top-0 inset-x-0 h-6 flex justify-center z-20">
                          <div className="w-32 h-5.5 bg-neutral-900 rounded-b-2xl"></div>
                        </div>
                        <div className="relative flex h-full w-full flex-col overflow-hidden rounded-[36px] bg-[#faf9f7]">
                          <div className="flex justify-between items-center px-5 pt-3 pb-0.5 text-[9px] font-bold text-neutral-900">
                            <span>9:41</span>
                            <div className="flex items-center gap-1">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/></svg>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M15.67 4H14V2h-4v2H8.33C7.6 4 7 4.6 7 5.33v15.33C7 21.4 7.6 22 8.33 22h7.33c.74 0 1.34-.6 1.34-1.33V5.33C17 4.6 16.4 4 15.67 4z"/></svg>
                            </div>
                          </div>
                          <div className="grid h-12 shrink-0 grid-cols-[36px_1fr_36px] items-center border-b border-black/5 bg-white px-3">
                            <span className="grid h-8 w-8 place-items-center rounded-xl text-neutral-500"><User className="h-4 w-4" aria-hidden="true" /></span>
                            <img src={redWordmark.src} alt="WingsLab" className="mx-auto h-auto w-[150px] max-h-8 object-contain" />
                            <span className="grid h-8 w-8 place-items-center rounded-xl text-neutral-800"><ShoppingBag className="h-4 w-4" aria-hidden="true" /></span>
                          </div>
                          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-5 pt-3">
                            {menuPreviewPromotions.length > 0 && (
                              <section className="mb-3" aria-label="Promociones del día">
                                <div className="mb-2 flex items-center justify-between">
                                  <h2 className="text-[15px] font-extrabold tracking-tight text-neutral-900">Promociones del día</h2>
                                </div>
                                <div className="flex gap-2 overflow-hidden">
                                  {menuPreviewPromotions.slice(0, 3).map((product) => (
                                    <article key={`preview-promo-${product.id}`} className="flex h-[82px] min-w-[200px] overflow-hidden rounded-2xl border border-[#f0dfd8] bg-white shadow-[0_3px_10px_rgba(95,35,23,.07)]">
                                      <div className="relative w-[66px] shrink-0 bg-neutral-50">
                                        {product.image && <img src={product.image} alt="" className="h-full w-full object-cover" />}
                                      </div>
                                      <div className="flex min-w-0 flex-1 flex-col justify-center p-2">
                                        <strong className="truncate text-[10px] font-extrabold text-neutral-900">{product.name}</strong>
                                        <span className="mt-0.5 text-[14px] font-black text-[#bb0a0e]">{formatCurrency(product.discountPrice ?? product.price)}</span>
                                        {product.discountPrice != null && product.discountPrice > 0 && <span className="text-[8px] text-neutral-400 line-through">{formatCurrency(product.price)}</span>}
                                      </div>
                                    </article>
                                  ))}
                                </div>
                              </section>
                            )}
                            <div className="mb-3 flex h-11 items-center gap-2.5 rounded-full border border-neutral-200 bg-white px-4 text-[13px] text-neutral-500 shadow-[0_4px_18px_rgba(23,23,23,.05)]">
                              <Search className="h-4 w-4 text-[#bb0a0e]" aria-hidden="true" /><span>¿Qué se te antoja hoy?</span>
                            </div>
                            <nav className="-mx-3 mb-3 flex h-[50px] gap-1 overflow-x-auto border-b border-neutral-200 bg-white px-2" aria-label="Categorías">
                              {storeCategories.map((category, index) => (
                                <span key={`preview-tab-${category.id}`} className={`flex shrink-0 items-center px-2.5 text-[11px] font-bold ${index === 0 ? 'border-b-[3px] border-[#bb0a0e] text-[#bb0a0e]' : 'text-neutral-500'}`}>
                                  {category.name}
                                </span>
                              ))}
                            </nav>
                            {storeCategories.length === 0 ? (
                              <div className="flex flex-col items-center justify-center h-full text-center">
                                <p className="text-xs text-neutral-400">Sin categorías disponibles</p>
                              </div>
                            ) : (
                              storeCategories.map((category) => (
                                 <section key={category.id} className="mb-4">
                                   <div className="mb-2 flex items-baseline justify-between">
                                     <h2 className="text-[17px] font-extrabold tracking-tight text-neutral-950">{category.name}</h2>
                                     <span className="rounded-full border border-[#f2d5d5] bg-[#fff5f5] px-2 py-1 text-[9px] font-bold text-[#a30a0e]">{category.products.length} {category.products.length === 1 ? 'producto' : 'productos'}</span>
                                   </div>
                                   {category.products.length === 0 ? (
                                     <div className="flex h-16 items-center justify-center rounded-xl border border-dashed border-neutral-200 bg-white">
                                       <p className="text-[10px] text-neutral-400">Sin productos</p>
                                     </div>
                                   ) : menuLayout === 'list' ? (
                                     <div className="flex flex-col gap-2">
                                       {category.products.map((product) => {
                                         const available = product.isAvailable !== false;
                                         const price = product.discountPrice ?? (product.sellBy === 'WEIGHT' ? product.unitPrice ?? product.price : product.price);
                                         return (
                                           <article key={product.id} className="flex min-w-0 gap-3 rounded-2xl border border-black/[0.05] bg-white p-3 shadow-[0_4px_14px_rgba(48,32,23,.06)]">
                                             <div className="relative h-28 w-28 shrink-0 self-center overflow-hidden rounded-2xl border border-black/[0.05] bg-gradient-to-br from-[#fbfaf9] to-[#efedea] p-1.5 shadow-[0_4px_12px_rgba(48,32,23,.08)]">
                                               {product.image ? (
                                                 <>
                                                   <div
                                                     className="absolute inset-0 h-full w-full overflow-hidden"
                                                     style={{ transform: `scale(${(product.imageZoom ?? 100) / 100})`, transformOrigin: 'center center' }}
                                                   >
                                                     <img src={product.image} alt={product.name} className="h-full w-full object-contain" style={{ objectPosition: product.imagePosition || undefined }} loading="lazy" />
                                                   </div>
                                                   {product.promoType === 'MULTI_BUY' && product.promoBuyQuantity && product.promoPayQuantity && (
                                                     <div className="absolute right-1.5 top-1.5 z-10 rounded-full bg-emerald-600/90 px-1.5 py-0.5 text-[8px] font-extrabold text-white shadow-sm">
                                                       {product.promoBuyQuantity}×{product.promoPayQuantity}
                                                     </div>
                                                   )}
                                                   {!available && (
                                                     <div className="absolute bottom-1.5 left-1.5 z-10 rounded-full bg-neutral-900/90 px-2 py-0.5 text-[8px] font-bold text-white">Agotado</div>
                                                   )}
                                                 </>
                                               ) : (
                                                 <div className="flex h-full w-full items-center justify-center text-[9px] text-neutral-400">Sin fotografía</div>
                                               )}
                                             </div>
                                             <div className="flex min-w-0 flex-1 flex-col gap-2">
                                               <div className="flex flex-col gap-0.5">
                                                 <h3 className="line-clamp-2 text-[15px] font-bold leading-tight tracking-[-0.015em] text-neutral-900">{product.name}</h3>
                                                 {product.description && <p className="line-clamp-2 text-xs leading-relaxed text-neutral-500">{product.description}</p>}
                                               </div>
                                               <div className="mt-auto flex items-center justify-between gap-2">
                                                 <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                                                   <span className={`text-[17px] font-black tracking-[-0.02em] ${product.discountPrice != null && product.discountPrice > 0 ? 'text-[#bb0a0e]' : 'text-neutral-950'}`}>{formatCurrency(price)}</span>
                                                   {product.discountPrice != null && product.discountPrice > 0 && <span className="text-[11px] text-neutral-400 line-through">{formatCurrency(product.price)}</span>}
                                                   {product.sellBy === 'WEIGHT' && <span className="text-[10px] text-neutral-400">/kg</span>}
                                                 </div>
                                                 <span className={`inline-flex min-h-10 min-w-[78px] shrink-0 items-center justify-center rounded-xl px-4 text-[11px] font-extrabold ${available ? 'bg-[#bb0a0e] text-white shadow-[0_4px_12px_rgba(187,10,14,.2)]' : 'bg-neutral-200 text-neutral-500'}`}>
                                                   {available ? 'Agregar' : 'Agotado'}
                                                 </span>
                                               </div>
                                             </div>
                                           </article>
                                         );
                                       })}
                                     </div>
                                   ) : (
                                     <div className="grid grid-cols-2 gap-2">
                                       {category.products.map((product) => (
                                         <article
                                           key={product.id}
                                           className="min-w-0 overflow-hidden rounded-[18px] border border-black/[0.05] bg-white shadow-[0_4px_12px_rgba(48,32,23,.08)]"
                                         >
                                            <div className="relative aspect-[4/3] overflow-hidden rounded-t-[17px] bg-neutral-50">
                                               {product.image ? (
                                                 <>
                                                   <div
                                                     className="absolute inset-0 h-full w-full overflow-hidden"
                                                     style={{ transform: `scale(${(product.imageZoom ?? 100) / 100})`, transformOrigin: 'center center' }}
                                                   >
                                                     <img
                                                       src={product.image}
                                                       alt={product.name}
                                                       className="h-full w-full object-contain"
                                                       style={{ objectPosition: product.imagePosition || undefined }}
                                                       loading="lazy"
                                                     />
                                                   </div>
                                                   {product.promoType === 'MULTI_BUY' && product.promoBuyQuantity && product.promoPayQuantity && (
                                                    <div className="absolute right-1.5 top-1.5 z-10 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[9px] font-extrabold text-white shadow-sm">
                                                       {product.promoBuyQuantity}×{product.promoPayQuantity}
                                                     </div>
                                                   )}
                                                 </>
                                               ) : (
                                                 <div className="flex h-full w-full items-center justify-center text-[9px] text-neutral-400">Sin fotografía</div>
                                               )}
                                             </div>
                                             <div className="p-2.5">
                                               <h3 className="line-clamp-2 min-h-[32px] text-[12px] font-extrabold leading-[1.18] tracking-[-.02em] text-neutral-900">{product.name}</h3>
                                               {product.description && <p className="mt-1 line-clamp-2 min-h-[30px] text-[10px] leading-[1.4] text-neutral-500">{product.description}</p>}
                                               <div className="mt-1.5 flex min-h-6 items-baseline gap-1.5">
                                                 <span className={`text-[15px] font-black ${product.discountPrice ? 'text-[#bb0a0e]' : 'text-neutral-950'}`}>
                                                   {formatCurrency(product.discountPrice ?? (product.sellBy === 'WEIGHT' ? product.unitPrice ?? product.price : product.price))}
                                                 </span>
                                                 {product.discountPrice != null && product.discountPrice > 0 && <span className="text-[10px] text-neutral-400 line-through">{formatCurrency(product.price)}</span>}
                                                 {product.sellBy === 'WEIGHT' && <span className="text-[9px] text-neutral-400">/kg</span>}
                                               </div>
                                               {!product.isAvailable && <span className="mt-1 inline-block text-[9px] font-bold text-neutral-500">Agotado</span>}
                                               <div className={`mt-2 flex min-h-10 items-center justify-center rounded-full text-[11px] font-extrabold text-white shadow-sm ${product.isAvailable ? 'bg-[#c40008]' : 'bg-neutral-300'}`}>
                                                 {product.isAvailable ? 'Agregar' : 'Agotado'}
                                               </div>
                                             </div>
                                         </article>
                                       ))}
                                     </div>
                                   )}
                                 </section>
                               ))
                             )}
                          </div>
                          <div className="grid h-[50px] shrink-0 grid-cols-5 items-center border-t border-black/5 bg-white px-2 text-center text-[7px] font-semibold text-neutral-500">
                            {['Inicio', 'Pedidos', 'Fidelidad', 'Perfil', 'Más'].map((item, index) => (
                              <span key={item} className={index === 0 ? 'text-red-700' : ''}>{item}</span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                    </div>

                ) : null}

                {(activeSection === 'settings' || (activeSection === 'store' && !profile && !loading)) ? (
                  <>
                  <SettingsSection
                    profile={profile}
                    setProfile={setProfile}
                    sessionUser={sessionUser}
                    storeDraft={storeDraft}
                    setStoreDraft={setStoreDraft}
                    platformCategories={platformCategories}
                    isSearchingAddress={isSearchingAddress}
                    addressSuggestions={addressSuggestions}
                    setAddressSuggestions={setAddressSuggestions}
                    ignoreAddressSearchRef={ignoreAddressSearchRef}
                    settingsMapRef={settingsMapRef}
                    settingsMarkerRef={settingsMarkerRef}
                    operatingHoursDraft={operatingHoursDraft}
                    setOperatingHoursDraft={setOperatingHoursDraft}
                    savingOperatingHours={savingOperatingHours}
                    currentPasswordDraft={currentPasswordDraft}
                    setCurrentPasswordDraft={setCurrentPasswordDraft}
                    newPasswordDraft={newPasswordDraft}
                    setNewPasswordDraft={setNewPasswordDraft}
                    confirmPasswordDraft={confirmPasswordDraft}
                    setConfirmPasswordDraft={setConfirmPasswordDraft}
                    savingPassword={savingPassword}
                    isOrderAlertSoundEnabled={isOrderAlertSoundEnabled}
                    orderAlertAudioState={orderAlertAudioState}
                    socketStatus={socketStatus}
                    socketStatusLabel={socketStatusLabel}
                    socketAttempts={socketAttempts}
                    token={token}
                    apiBase={apiBase}
                    activeSettingsTab={activeSettingsTab}
                    setActiveSettingsTab={setActiveSettingsTab}
                    settingsTabs={settingsTabs}
                    savingStoreProfile={savingStoreProfile}
                    onOpenLogoModal={openLogoModal}
                    onOpenCoverImageModal={openCoverImageModal}
                    saveStoreProfile={saveStoreProfile}
                    saveOperatingHours={saveOperatingHours}
                    savePasswordChange={savePasswordChange}
                    handleOrderAlertSoundToggle={handleOrderAlertSoundToggle}
                    playIncomingOrderAlert={playIncomingOrderAlert}
                    onEnablePush={() => subscribeToPush(token || '')}
                    pushToast={pushToast}
                    businessTypeLabel={businessTypeLabel}
                    Field={Field}
                    TextAreaField={TextAreaField}
                    ToggleField={ToggleField}
                  />
                    <ManualReviewPanel apiBase={apiBase} token={token || ''} />
                  </>
                ) : null}
              </div>
            </div>
          </div>

            {selectedOrderForEtaExtension ? (() => {
              const isStore = profile?.businessType && profile.businessType !== 'RESTAURANT';
              const isScheduledOrder = Boolean(selectedOrderForEtaExtension.scheduledDeliveryAt);
              const scheduledRemainingMs = isScheduledOrder
                ? new Date(selectedOrderForEtaExtension.scheduledDeliveryAt!).getTime() - kitchenClockNow
                : null;
              const remainingMs = isScheduledOrder
                ? scheduledRemainingMs
                : getPreparationRemainingMs(selectedOrderForEtaExtension, kitchenClockNow);
              const isUrgent = typeof remainingMs === 'number' && remainingMs <= 2 * 60 * 1000;
              const orderLabel = (selectedOrderForEtaExtension as any).dailyCounter
                ? `#${String((selectedOrderForEtaExtension as any).dailyCounter).padStart(2, '0')}`
                : selectedOrderForEtaExtension.orderReference.slice(-6);

              return (
                <div
                  className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 px-4 py-6 backdrop-blur-sm"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="extend-eta-title"
                >
                  <div
                    className="absolute inset-0"
                    onClick={() => setSelectedOrderForEtaExtension(null)}
                    aria-hidden="true"
                  />
                  <div className="wl-eta-modal relative z-10 w-full max-w-md">
                    <div className="wl-eta-header">
                      <span className="wl-eta-icon"><Clock aria-hidden="true" /></span>
                      <div className="wl-eta-heading">
                        <p>{isStore || isScheduledOrder ? 'Entrega programada' : 'Tiempo de preparación'}</p>
                        <h3 id="extend-eta-title">
                          {isStore
                            ? `Reprogramar entrega ${orderLabel}`
                            : isScheduledOrder
                              ? `Retrasar entrega ${orderLabel}`
                              : `Agregar tiempo a ${orderLabel}`}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedOrderForEtaExtension(null)}
                        className="wl-eta-close"
                        aria-label="Cerrar"
                      >
                        <X aria-hidden="true" />
                      </button>
                    </div>

                    <div className={`wl-eta-status ${isUrgent && !isStore ? 'is-urgent' : ''}`}>
                      {!isStore && (
                        <>
                          <p className="wl-eta-status-label">
                            {isScheduledOrder ? 'Tiempo hasta la entrega acordada' : 'Tiempo restante'}
                          </p>
                          <p className="wl-eta-countdown">
                            {isScheduledOrder && typeof remainingMs === 'number'
                              ? remainingMs <= 0
                                ? `Entrega atrasada hace ${Math.max(1, Math.floor(Math.abs(remainingMs) / 60000))} min`
                                : `${Math.max(1, Math.ceil(remainingMs / 60000))} min para la entrega`
                              : <CountdownText order={selectedOrderForEtaExtension} />}
                          </p>
                          {!isScheduledOrder && typeof remainingMs === 'number' && remainingMs <= 2 * 60 * 1000 && remainingMs > 0 ? (
                            <p className="wl-eta-warning">El tiempo está por agotarse. Agrega minutos si cocina lo necesita.</p>
                          ) : null}
                        </>
                      )}
                      {isStore ? (
                        <div className="space-y-3">
                          <p className="text-xs font-semibold opacity-80">Entrega programada actual: {formatDate(selectedOrderForEtaExtension.estimatedDeliveryTime || selectedOrderForEtaExtension.createdAt)}</p>
                          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
                            <div className="min-w-0">
                              <label className="text-[10px] font-bold uppercase tracking-wider opacity-70">Nueva fecha</label>
                              <input
                                type="date"
                                value={rescheduleDate || (selectedOrderForEtaExtension.estimatedDeliveryTime ? mexicoCityDateInputValue(new Date(selectedOrderForEtaExtension.estimatedDeliveryTime)) : '')}
                                onChange={(e) => setRescheduleDate(e.target.value)}
                                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm font-semibold text-neutral-900 outline-none transition focus:border-black/20"
                              />
                            </div>
                            <div className="min-w-0">
                              <label className="text-[10px] font-bold uppercase tracking-wider opacity-70">Nueva hora</label>
                              <input
                                type="time"
                                value={rescheduleTime || (selectedOrderForEtaExtension.estimatedDeliveryTime ? mexicoCityTimeInputValue(new Date(selectedOrderForEtaExtension.estimatedDeliveryTime)) : '')}
                                onChange={(e) => setRescheduleTime(e.target.value)}
                                className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm font-semibold text-neutral-900 outline-none transition focus:border-black/20"
                              />
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={activeActionKey === `${selectedOrderForEtaExtension.id}:reprogram`}
                            onClick={async () => {
                              const eta = selectedOrderForEtaExtension.estimatedDeliveryTime
                                ? new Date(selectedOrderForEtaExtension.estimatedDeliveryTime)
                                : new Date();
                              const defaultDate = mexicoCityDateInputValue(eta);
                              const defaultTime = mexicoCityTimeInputValue(eta);
                              const dateStr = rescheduleDate || defaultDate;
                              const timeStr = rescheduleTime || defaultTime;
                              const newDateTime = mexicoCityWallTimeToDate(dateStr, timeStr);
                              const currentEta = selectedOrderForEtaExtension.estimatedDeliveryTime ? new Date(selectedOrderForEtaExtension.estimatedDeliveryTime).getTime() : Date.now();
                              if (Math.abs(newDateTime.getTime() - currentEta) < 60000) {
                                setSelectedOrderForEtaExtension(null);
                                return;
                              }
                              setActiveActionKey(`${selectedOrderForEtaExtension.id}:reprogram`);
                              try {
                                await requestJson({
                                  apiBase,
                                  path: `/restaurant-panel/pedidos/${selectedOrderForEtaExtension.id}/reprogramar-entrega`,
                                  token,
                                  options: {
                                    method: 'POST',
                                    body: JSON.stringify({ estimatedDeliveryAt: newDateTime.toISOString() }),
                                  },
                                  fallbackMessage: 'No se pudo reprogramar la entrega.',
                                });
                                await loadOrdersOnly();
                                pushToast('success', 'Entrega reprogramada', `Nueva entrega programada para ${newDateTime.toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'short' })}.`);
                                setRescheduleDate('');
                                setRescheduleTime('');
                                setSelectedOrderForEtaExtension(null);
                              } catch (err) {
                                const message = getRequestErrorMessage(err, 'No se pudo reprogramar la entrega.');
                                pushToast('error', 'Error al reprogramar', message);
                              } finally {
                                setActiveActionKey(null);
                              }
                            }}
                            className="w-full rounded-2xl border border-sky-200 bg-sky-600 px-4 py-3 text-center text-sm font-bold text-white shadow-sm transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-500"
                          >
                            Reprogramar entrega
                          </button>
                        </div>
                      ) : (
                        <p className="wl-eta-estimate">
                          {isScheduledOrder ? 'Entrega acordada: ' : 'Hora estimada para el cliente: '}
                          <strong>{formatDate(selectedOrderForEtaExtension.scheduledDeliveryAt || selectedOrderForEtaExtension.estimatedDeliveryTime || selectedOrderForEtaExtension.createdAt)}</strong>
                          {selectedOrderForEtaExtension.etaExtendedMinutes ? ` · +${selectedOrderForEtaExtension.etaExtendedMinutes} min acumulados` : ''}
                        </p>
                      )}
                    </div>

                    <div className="wl-eta-options-heading"><strong>{isScheduledOrder ? 'Retrasar entrega' : 'Agregar tiempo'}</strong><span>Elige cuánto añadir</span></div>
                    <div className="wl-eta-options">
                      {[5, 10, 15, 20].map((minutes) => (
                        <button
                          key={minutes}
                          type="button"
                          disabled={activeActionKey === `${selectedOrderForEtaExtension.id}:extend-${minutes}`}
                          onClick={async () => {
                            const updated = await extendPreparationTime(selectedOrderForEtaExtension.id, minutes);
                            if (updated) {
                              setRescheduleDate('');
                              setRescheduleTime('');
                              setSelectedOrderForEtaExtension(null);
                            }
                          }}
                          className="wl-eta-option"
                          aria-label={`Agregar ${minutes} minutos`}
                        >
                          <strong>+{minutes}</strong><span>min</span>
                        </button>
                      ))}
                    </div>

                    <p className="wl-eta-note">
                      {isScheduledOrder
                        ? 'La nueva hora acordada se actualizará para el cliente y se registrará en el seguimiento.'
                        : 'El cliente verá la nueva hora estimada y se registrará el ajuste en el seguimiento del pedido.'}
                    </p>
                  </div>
                </div>
              );
            })() : null}

          {/* Modal de Confirmación de Entrega de Emergencia para Restaurante */}
          {emergencyDeliveryOrderId ? (
            <div
              className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm animate-fade-in"
              role="dialog"
              aria-modal="true"
            >
              <div
                className="absolute inset-0"
                onClick={() => setEmergencyDeliveryOrderId(null)}
                aria-hidden="true"
              />
              <div className="relative w-full max-w-[500px] overflow-hidden rounded-[28px] bg-white p-6 shadow-[0_32px_110px_rgba(15,15,15,0.35)] border border-black/5 animate-scale-up">
                <div className="text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600 mb-4 border border-rose-100 animate-pulse">
                    <AlertTriangle className="h-7 w-7" />
                  </div>
                  <h3 className="text-xl font-bold text-neutral-950 tracking-tight">
                    ¿Marcar como entregado?
                  </h3>
                  <p className="mt-3 text-sm text-neutral-600 leading-relaxed">
                    Esta acción <strong className="text-rose-600 font-semibold">solo debe realizarse en casos de emergencia</strong> o fuerza mayor.
                  </p>

                  <div className="mt-5 rounded-2xl bg-rose-50/70 p-4 border border-rose-100/60 text-left">
                    <div className="flex gap-2.5">
                      <Info className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                      <div className="text-xs text-rose-800 leading-relaxed space-y-1.5 font-medium">
                        <p>
                          Usa esta opción únicamente si verificaste que el cliente recibió el pedido y el repartidor no puede finalizarlo desde su enlace.
                        </p>
                        <p>
                          El pedido se cerrará y el enlace de reparto dejará de funcionar. El motivo quedará registrado.
                        </p>
                      </div>
                    </div>
                  </div>

                  <label className="mt-4 block text-left text-xs font-bold text-neutral-700">Motivo de emergencia
                    <textarea value={emergencyReason} onChange={event => setEmergencyReason(event.target.value)} maxLength={500} rows={3} placeholder="Describe qué ocurrió (mínimo 10 caracteres)" className="mt-2 w-full rounded-xl border border-neutral-300 p-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500" />
                  </label>
                  <label className="mt-3 flex items-start gap-2 text-left text-xs text-neutral-700"><input type="checkbox" checked={emergencyConfirmed} onChange={event => setEmergencyConfirmed(event.target.checked)} className="mt-0.5" /><span>Confirmo que el cliente recibió el pedido{orders.find(order => order.id === emergencyDeliveryOrderId)?.paymentMethod === 'CASH' ? ' y que se recibió el efectivo' : ''}.</span></label>

                  <div className="mt-6 flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const orderId = emergencyDeliveryOrderId;
                        setEmergencyDeliveryOrderId(null);
                        void runOrderAction(orderId, 'delivered', { emergencyReason: emergencyReason.trim(), cashReceived: true, preserveFailedAction: false });
                      }}
                      disabled={!emergencyConfirmed || emergencyReason.trim().length < 10}
                      className="w-full rounded-full bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white py-3.5 text-sm font-bold shadow-md shadow-rose-600/10 hover:shadow-rose-600/25 transition disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Sí, marcar como entregado (Emergencia)
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmergencyDeliveryOrderId(null)}
                      className="w-full rounded-full border border-neutral-200 bg-white hover:bg-neutral-50 active:scale-[0.98] text-neutral-700 py-3.5 text-sm font-semibold transition"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Modal de Confirmación de Quitar Repartidor */}
          {unassignConfirmOrderId ? (
            <div
              className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm animate-fade-in"
              role="dialog"
              aria-modal="true"
            >
              <div
                className="absolute inset-0"
                onClick={() => setUnassignConfirmOrderId(null)}
                aria-hidden="true"
              />
              <div className="relative w-full max-w-[460px] overflow-hidden rounded-[28px] bg-white p-6 shadow-[0_32px_110px_rgba(15,15,15,0.35)] border border-black/5 animate-scale-up">
                <div className="text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 mb-4 border border-amber-100">
                    <AlertTriangle className="h-7 w-7" />
                  </div>
                  <h3 className="text-xl font-bold text-neutral-950 tracking-tight">
                    ¿Quitar repartidor?
                  </h3>
                  <p className="mt-3 text-sm text-neutral-600 leading-relaxed">
                    El pedido será <strong className="font-semibold text-amber-600">desasignado del repartidor actual</strong> y se asignará automáticamente a otro disponible o quedará en espera.
                  </p>

                  <div className="mt-6 flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const orderId = unassignConfirmOrderId;
                        setUnassignConfirmOrderId(null);
                        void runOrderAction(orderId, 'quitarRepartidor');
                      }}
                      className="w-full rounded-full bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white py-3.5 text-sm font-bold shadow-md shadow-rose-600/10 hover:shadow-rose-600/25 transition"
                    >
                      Sí, quitar repartidor
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnassignConfirmOrderId(null)}
                      className="w-full rounded-full border border-neutral-200 bg-white hover:bg-neutral-50 active:scale-[0.98] text-neutral-700 py-3.5 text-sm font-semibold transition"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}


          {isMobileNavOpen ? (
            <div id="wl-mobile-navigation" role="dialog" aria-modal="true" aria-label="Menú del restaurante" className="fixed inset-0 z-50 lg:hidden">
              <div className="absolute inset-0 bg-black/40" onClick={() => setIsMobileNavOpen(false)} />
              <aside className="wl-admin-mobile-sidebar absolute left-0 top-0 flex h-full w-[300px] max-w-[86vw] flex-col overflow-hidden bg-white shadow-[0_24px_90px_rgba(15,15,15,0.18)]">
                <div className="shrink-0 border-b border-black/5 px-5 py-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="wl-admin-side-logo"><img className="wl-admin-logo-light" src={redWordmark.src} alt="WingsLab" /><img className="wl-admin-logo-dark" src={whiteWordmark.src} alt="" aria-hidden="true" /></div>
                    <button
                      type="button"
                      onClick={() => setIsMobileNavOpen(false)}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-black/10 bg-white text-neutral-700 transition hover:bg-neutral-50"
                      aria-label="Cerrar menu"
                    >
                      <X className="h-5 w-5" strokeWidth={1.8} />
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
                  <div className="wl-admin-business">
                    <p className="wl-admin-business-label">Operación</p>
                    <p className="wl-admin-business-name">{restaurantName}</p>
                    <p className="wl-admin-business-status"><span className={isBusinessOpen && isWithinHours && !isBusinessPaused ? 'is-open' : ''} aria-hidden="true" />{operationalStatusLabel}</p>
                  </div>

                  <nav className="wl-admin-nav mt-6 grid gap-2" aria-label="Navegación del restaurante">
                    {navigationItems.map((item) => {
                      const showOrderWarning = item.key === 'orders' && activeSection !== 'orders' && activeOrders.length > 0;
                      return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setActiveSection(item.key);
                          setIsMobileNavOpen(false);
                        }}
                        aria-current={activeSection === item.key ? 'page' : undefined}
                        className="wl-admin-nav-item"
                      >
                        <RestaurantNavIcon kind={item.key} />
                        <span className="flex-1">{item.label}</span>
                        {showOrderWarning && <span className="wl-admin-nav-count" aria-label={`${activeOrders.length} pedidos activos`}>{activeOrders.length}</span>}
                      </button>
                    );
                    })}
                  </nav>
                </div>

                <div className="wl-admin-sidebar-footer shrink-0 border-t border-black/5 bg-white px-4 py-5">
                  <div className="grid gap-2">
                    <ThemeToggle darkMode={darkMode} onToggle={toggleDarkMode} />
                    <button
                      type="button"
                      aria-label="Cerrar sesión"
                      onClick={() => {
                        const isBusinessOpen = profile?.isAcceptingOrders ?? false;
                        if (isBusinessOpen) {
                          setShowLogoutWarningModal(true);
                        } else {
                          void remoteLogout('Sesion cerrada. Regresaste al login.');
                        }
                      }}
                      className="wl-admin-logout-button"
                    >
                      <span className="wl-admin-logout-icon" aria-hidden="true"><LogOut /></span>
                      <span className="wl-admin-logout-copy"><strong>Cerrar sesión</strong><small>Salir de tu cuenta</small></span>
                    </button>
                  </div>
                </div>
              </aside>
            </div>
          ) : null}
          {showClosePromptModal ? (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 px-4 py-6">
              <div
                className="absolute inset-0"
                onClick={() => {}}
              />
              <div className="relative w-full max-w-[520px] rounded-[32px] border border-black/5 bg-[linear-gradient(180deg,#fffdf8_0%,#f6f1e6_100%)] p-6 shadow-[0_30px_90px_rgba(15,15,15,0.22)]">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-neutral-400">
                      Horario de Cierre
                    </p>
                    <h3 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-neutral-950">
                      ¿Deseas cerrar ahora?
                    </h3>
                    <p className="mt-3 text-sm leading-6 text-neutral-600">
                      Tu horario de cierre programado ha llegado. Puedes cerrar el restaurante ahora para dejar de recibir pedidos, o mantenerlo abierto un momento más.
                    </p>
                    <p className="mt-2 text-xs leading-5 text-neutral-500 font-medium">
                      Si no eliges mantenerla abierta, la tienda se cerrará automáticamente en 2 minutos.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowClosePromptModal(false)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-black/10 bg-white text-neutral-700 transition hover:bg-neutral-50"
                    aria-label="Cerrar aviso"
                  >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M18 6L6 18M6 6L18 18"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
                <div className="mt-8 flex items-center justify-end gap-3 border-t border-black/5 pt-5">
                  <button
                    type="button"
                    disabled={extendingHours}
                    onClick={handleExtendHours}
                    className="inline-flex h-[52px] items-center justify-center rounded-full border border-black/10 bg-white px-6 font-medium text-neutral-800 transition hover:bg-neutral-50 disabled:opacity-50"
                  >
                    {extendingHours ? 'Extendiendo...' : 'Mantener Abierto'}
                  </button>
                  <button
                    type="button"
                    disabled={updatingOperationalStatus}
                    onClick={() => {
                      setShowClosePromptModal(false);
                      if (profile?.isAcceptingOrders) {
                        void toggleOperationalStatus();
                      }
                    }}
                    className="inline-flex h-[52px] items-center justify-center rounded-full bg-neutral-900 px-6 font-medium text-white transition hover:bg-neutral-800 disabled:opacity-50"
                  >
                    Cerrar Ahora
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {isStatusBlockedModalOpen ? (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 px-4 py-6">
              <div
                className="absolute inset-0"
                onClick={() => setIsStatusBlockedModalOpen(false)}
              />
              <div className="relative w-full max-w-[520px] rounded-[32px] border border-black/5 bg-[linear-gradient(180deg,#fffdf8_0%,#f6f1e6_100%)] p-6 shadow-[0_30px_90px_rgba(15,15,15,0.22)]">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-neutral-400">
                      Estado administrativo
                    </p>
                    <h3 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-neutral-950">
                      No puedes abrir el restaurante
                    </h3>
                    <p className="mt-3 text-sm leading-6 text-neutral-600">
                      Tu restaurante está {profile?.status === 'DELETED' ? 'eliminado' : 'suspendido'} por administración.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsStatusBlockedModalOpen(false)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-black/10 bg-white text-neutral-700 transition hover:bg-neutral-50"
                    aria-label="Cerrar aviso"
                  >
                    <X className="h-5 w-5" strokeWidth={1.8} />
                  </button>
                </div>

                <div className="mt-5 rounded-[24px] border border-amber-200 bg-amber-50 px-4 py-4 text-sm leading-6 text-amber-900">
                  <span className="font-semibold">Motivo:</span>{' '}
                  {profile?.statusReason?.trim() || 'No hay un motivo registrado. Contacta a administración.'}
                </div>

                <div className="mt-5 rounded-[24px] border border-black/5 bg-white/80 px-4 py-4 text-sm leading-6 text-neutral-600">
                  {profile?.statusReason?.includes('pago vencido') || profile?.statusReason?.includes('impago') ? (
                    <span>
                      Tu restaurante tiene un saldo pendiente asociado a un periodo vencido. Contacta a administración para revisar el estado de cuenta y las opciones disponibles de regularización.
                    </span>
                  ) : (
                    <span>
                      Solo el panel de administración puede reactivar el restaurante. Cuando administración lo deje en estado activo,
                      aquí podrás volver a mover el switch de abierto/cerrado normalmente.
                    </span>
                  )}
                </div>

                <div className="mt-6 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setIsStatusBlockedModalOpen(false)}
                    className="rounded-full bg-neutral-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800"
                  >
                    Entendido
                  </button>
                </div>
              </div>
            </div>
          ) : null}



          {/* Modal de Confirmación de Cancelación de Pedido */}
          {cancelConfirmOrder ? (
            <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm animate-fade-in" role="dialog" aria-modal="true">
              <div className="absolute inset-0" onClick={() => setCancelConfirmOrder(null)} aria-hidden="true" />
              <div className="relative w-full max-w-[460px] overflow-hidden rounded-[28px] bg-white p-6 shadow-[0_32px_110px_rgba(15,15,15,0.35)] border border-black/5 animate-scale-up">
                <div className="text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600 mb-4 border border-rose-100">
                    <svg className="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10"/><path d="M12 8v4m0 4h.01"/>
                    </svg>
                  </div>
                  <h3 className="text-xl font-bold text-neutral-950 tracking-tight">¿Cancelar pedido?</h3>
                  <p className="mt-3 text-sm text-neutral-600 leading-relaxed">
                    Esta acción <strong className="text-rose-600 font-semibold">no se puede deshacer</strong>.
                    El pedido será cancelado y se notificará al cliente y al repartidor (si está asignado).
                  </p>

                  <div className="mt-5 rounded-2xl bg-amber-50/70 p-4 border border-amber-100/60 text-left">
                    <div className="flex gap-2.5">
                      <Info className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="text-xs text-amber-800 leading-relaxed space-y-2 font-medium">
                        <p>Al cancelar:</p>
                        <ul className="list-disc pl-4 space-y-1">
                          <li>El cliente recibirá una notificación de cancelación.</li>
                          <li>El repartidor será desasignado automáticamente.</li>
                          <li>Si el pago fue con tarjeta, el reembolso se procesa automáticamente.</li>
                        </ul>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5">
                    <label className="block text-left text-xs font-semibold text-neutral-600 mb-1.5">
                      Motivo de cancelación <span className="text-rose-500">*</span>
                    </label>
                    <textarea
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Describe por qué cancelas el pedido (mín. 10 caracteres)"
                      rows={3}
                      className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm font-medium text-neutral-900 placeholder-neutral-400 outline-none focus:border-rose-300 focus:bg-white focus:ring-2 focus:ring-rose-200/50 transition resize-none"
                    />
                    {cancelReason.trim().length > 0 && cancelReason.trim().length < 10 && (
                      <p className="mt-1 text-xs font-semibold text-rose-500">Mínimo 10 caracteres</p>
                    )}
                  </div>

                  <div className="mt-6 flex flex-col gap-2.5">
                    <button
                      type="button"
                      disabled={cancelReason.trim().length < 10 || cancelOrderProcessing}
                      onClick={async () => {
                        if (cancelOrderProcessingRef.current) return;
                        cancelOrderProcessingRef.current = true;
                        setCancelOrderProcessing(true);
                        try {
                          await requestJson({
                            apiBase,
                            path: `/restaurant-panel/pedidos/${cancelConfirmOrder.id}/cancelar`,
                            token,
                            options: { method: 'PATCH', body: JSON.stringify({ reason: cancelReason.trim() }) },
                            fallbackMessage: 'No se pudo cancelar el pedido.',
                          });
                          setCancelConfirmOrder(null);
                          pushToast('success', 'Pedido cancelado', `Motivo: ${cancelReason.trim()}`);
                          loadOrdersOnly();
                        } catch (err: any) {
                          pushToast('error', 'Error', err?.message || 'No se pudo cancelar.');
                        } finally {
                          cancelOrderProcessingRef.current = false;
                          setCancelOrderProcessing(false);
                        }
                      }}
                      className="w-full rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] text-white py-3.5 text-sm font-bold shadow-md shadow-rose-600/10 hover:shadow-rose-600/25 transition"
                    >
                      {cancelOrderProcessing ? 'Cancelando…' : 'Sí, cancelar pedido'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCancelConfirmOrder(null)}
                      className="w-full rounded-full border border-neutral-200 bg-white hover:bg-neutral-50 active:scale-[0.98] text-neutral-700 py-3.5 text-sm font-semibold transition"
                    >
                      No, mantener pedido
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}



        </div>
      )}

      {showPromoModal && promoImageUrl && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm px-4 p-6 animate-fade-in">
          <div className="relative w-full max-w-sm sm:max-w-md bg-white rounded-3xl overflow-hidden shadow-2xl animate-scale-up">
            <button
              type="button"
              onClick={() => setShowPromoModal(false)}
              className="absolute top-4 right-4 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70 hover:scale-110"
            >
              <X className="w-4 h-4" strokeWidth={2.5} />
            </button>
            <div className="relative w-full overflow-hidden bg-transparent">
              <img
                src={promoImageUrl}
                alt="Aviso Especial"
                className="w-full h-auto max-h-[65vh] object-contain block mx-auto"
              />
            </div>
            <div className="p-5 flex justify-center bg-white border-t border-black/5">
              <button
                type="button"
                onClick={() => setShowPromoModal(false)}
                className="w-full rounded-2xl bg-neutral-950 py-3.5 text-sm font-bold text-white transition hover:bg-neutral-800 active:scale-95 shadow-sm"
              >
                ¡Entendido!
              </button>
            </div>
          </div>
        </div>
      )}

      {editingCategory && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-category-title"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setEditingCategory(null); }}
        >
          <div className="w-full max-w-md rounded-3xl border border-neutral-200 bg-white p-6 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-red-600">Menú WingsLab</p>
                <h2 id="edit-category-title" className="mt-1 text-xl font-bold text-neutral-950 dark:text-white">Editar categoría</h2>
                <p className="mt-1 text-xs text-neutral-500">El nombre aparecerá en el menú de tus clientes.</p>
              </div>
              <button type="button" onClick={() => setEditingCategory(null)} aria-label="Cerrar" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-neutral-500 transition hover:bg-neutral-100 dark:hover:bg-zinc-800">
                <X className="h-4 w-4" strokeWidth={2.4} />
              </button>
            </div>
            <label className="mt-6 block text-[13px] font-semibold text-neutral-800 dark:text-neutral-200">
              Nombre de la categoría
              <input
                autoFocus
                maxLength={40}
                value={categoryNameDraft}
                onChange={(event) => setCategoryNameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void saveCategoryName();
                  if (event.key === 'Escape') setEditingCategory(null);
                }}
                className="mt-2 min-h-12 w-full rounded-2xl border border-neutral-200 bg-neutral-50 px-4 text-sm font-semibold text-neutral-900 outline-none transition focus:border-red-400 focus:ring-4 focus:ring-red-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
              />
            </label>
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={() => setEditingCategory(null)} className="min-h-12 flex-1 rounded-2xl border border-neutral-200 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 dark:border-zinc-700 dark:text-neutral-200 dark:hover:bg-zinc-800">Cancelar</button>
              <button type="button" disabled={!categoryNameDraft.trim() || categoryNameDraft.trim() === editingCategory.name || savingCategoryName} onClick={() => void saveCategoryName()} className="min-h-12 flex-[1.4] rounded-2xl bg-red-600 text-sm font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
                {savingCategoryName ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function RestaurantNavIcon({ kind }: { kind: RestaurantPortalSection }) {
  const icons = { dashboard: HomeIcon, orders: ClipboardList, store: Store, campaigns: Megaphone, 'menu-content': Layers, customers: Users, loyalty: Award, inperson: ShoppingBag, support: MessageSquareText, settings: Settings, drivers: Bike };
  const Icon = icons[kind];
  return <Icon className="h-5 w-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />;
}


function WeightInputField({ label, value, onChange, placeholder }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  inputMode?: 'decimal';
}) {
  const [text, setText] = useState(value);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);

  return (
    <Field
      label={label}
      value={text}
      placeholder={placeholder}
      inputMode="decimal"
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setText(value); }}
      onChange={(next) => {
        const normalized = decimalInput(next);
        if (normalized === null) return;
        setText(normalized);
        onChange(normalized);
      }}
    />
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  inputRef,
  onKeyDown,
  onFocus,
  onBlur,
  id,
  autoComplete,
  inputMode,
  maxLength,
  error,
  hint,
  disabled = false,
  required = false,
  icon,
  variant = 'default',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  type?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  id?: string;
  autoComplete?: string;
  inputMode?: 'text' | 'tel' | 'email' | 'numeric' | 'decimal' | 'search' | 'url' | 'none';
  maxLength?: number;
  error?: string;
  hint?: string;
  disabled?: boolean;
  required?: boolean;
  icon?: React.ReactNode;
  /** `app`: tratamiento de producto (login). `default`: estilo vigente del panel. */
  variant?: 'default' | 'app';
}) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const errorId = error && id ? `${id}-error` : undefined;
  const hintId = hint && id ? `${id}-hint` : undefined;
  const isApp = variant === 'app';
  const hasAdornment = Boolean(icon) || isPassword;

  const inputClassName = isApp
    ? [
        'block w-full min-w-0 rounded-xl border bg-white text-[15px] font-medium text-slate-900',
        'transition-[border-color,box-shadow] duration-150 outline-none',
        'placeholder:font-normal placeholder:text-slate-400',
        'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400',
        hasAdornment ? 'h-14' : 'h-14 px-4',
        icon ? 'pl-12' : 'pl-4',
        isPassword ? 'pr-12' : 'pr-4',
        error
          ? 'border-rose-300 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10'
          : 'border-slate-200 hover:border-slate-300 focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15',
      ].join(' ')
    : `block w-full min-w-0 rounded-[18px] border py-3.5 text-base font-medium text-neutral-950 transition-all duration-300 outline-none placeholder:text-neutral-400 hover:bg-neutral-100/80 focus:bg-white focus:ring-4 disabled:cursor-not-allowed disabled:opacity-60 sm:text-[15px] ${
        error
          ? 'border-rose-300 bg-rose-50/40 focus:border-rose-400 focus:ring-rose-400/20'
          : 'border-black/5 bg-neutral-100/50 focus:border-sky-400 focus:ring-sky-400/20 focus:shadow-md'
      } ${isPassword ? 'pr-14' : 'pr-5'} ${icon ? 'pl-12' : 'pl-5'}`;

  return (
    <label className="group grid min-w-0 gap-2" htmlFor={id}>
      <span
        className={
          isApp
            ? 'text-[13px] font-medium leading-none text-slate-500 transition-colors group-focus-within:text-sky-600'
            : 'text-[12px] font-bold uppercase tracking-[0.1em] text-neutral-600 transition-colors group-focus-within:text-sky-500'
        }
      >
        {label}
      </span>
      <div className="relative">
        {icon ? (
          <span
            className={`pointer-events-none absolute inset-y-0 left-0 flex w-12 items-center justify-center ${
              isApp
                ? 'text-slate-400 transition-colors group-focus-within:text-sky-600'
                : 'text-neutral-400 transition-colors group-focus-within:text-sky-500'
            }`}
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
        <input
          id={id}
          ref={inputRef}
          type={isPassword && showPassword ? 'text' : type}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          maxLength={maxLength}
          required={required}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
          className={inputClassName}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword((current) => !current)}
            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            aria-pressed={showPassword}
            disabled={disabled}
            className={`absolute inset-y-0 right-0 flex w-12 items-center justify-center transition-colors duration-150 ${
              isApp
                ? 'rounded-r-xl text-slate-400 hover:text-sky-600 focus-visible:text-sky-600'
                : 'my-auto h-8 w-8 rounded-full text-neutral-400 hover:bg-sky-500/10 hover:text-sky-600'
            }`}
          >
            {showPassword ? <EyeSlashIcon /> : <EyeIcon />}
          </button>
        )}
      </div>
      {error ? (
        <span id={errorId} role="alert" className={`text-[13px] font-medium ${isApp ? 'text-rose-600' : 'text-rose-600'}`}>
          {error}
        </span>
      ) : null}
      {!error && hint ? (
        <span id={hintId} className={`text-[13px] ${isApp ? 'text-slate-500' : 'text-neutral-500'}`}>
          {hint}
        </span>
      ) : null}
    </label>
  );
}

function EyeIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
        d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function EyeSlashIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
        d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
      />
    </svg>
  );
}

function EditableNumberInput({
  value,
  onCommit,
  min,
  integer = false,
  placeholder,
  className,
  ariaLabel,
}: {
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  integer?: boolean;
  step?: string;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState<string>(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  function commit() {
    const parsed = text.trim() ? Number(text) : NaN;
    let next = Number.isFinite(parsed) ? parsed : 0;
    if (integer) next = Math.trunc(next);
    if (min !== undefined && next < min) next = min;
    setText(String(next));
    onCommit(next);
  }

  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      aria-label={ariaLabel}
      value={text}
      onFocus={(event) => {
        // Si muestra 0, lo seleccionamos para que escribir lo reemplace al instante.
        if (text === '0' || text === '0.0' || text === '0.00') event.target.select();
      }}
      onChange={(event) => {
        const raw = event.target.value;
        const next = integer
          ? (/^\d*$/.test(raw) ? raw : null)
          : decimalInput(raw);
        if (next === null) return;
        // Permitimos borrar hasta dejar el campo vacío.
        setText(next);
        if (next.trim()) {
          const parsed = Number(next);
          if (Number.isFinite(parsed) && (min === undefined || parsed >= min)) onCommit(parsed);
        }
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      placeholder={placeholder}
      className={className}
    />
  );
}

const BUSINESS_TYPE_LABELS: Record<string, string> = {
  RESTAURANT: 'Restaurante',
  STORE: 'Tienda',
};

function businessTypeLabel(type?: string | null): string {
  return (type && BUSINESS_TYPE_LABELS[type]) || 'Restaurante';
}

function CategoryScroller({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setEdges({
      left: element.scrollLeft > 1,
      right: element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
    });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener('scroll', update, { passive: true });
    return () => { observer.disconnect(); element.removeEventListener('scroll', update); };
  }, []);

  return (
    <div>
      <div className="relative">
        {edges.left && <div aria-hidden="true" className="wl-category-scroll-fade is-left" />}
        <div ref={ref} tabIndex={0} role="region" aria-label="Lista desplazable de categorías" className="wl-category-scroll overflow-x-auto overscroll-x-contain pb-1 scrollbar-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500" style={{ WebkitOverflowScrolling: 'touch' }}>
          {children}
        </div>
        {edges.right && <div aria-hidden="true" className="wl-category-scroll-fade is-right" />}
      </div>
    </div>
  );
}

function ToggleField({
  label,
  checked,
  onChange,
  description,
  compact = false,
  mobileCompact = false,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  compact?: boolean;
  mobileCompact?: boolean;
  disabled?: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-[24px] border border-white/40 bg-white/40 backdrop-blur-sm shadow-[0_4px_20px_-10px_rgba(0,0,0,0.05)] transition-all hover:bg-white/60 ${compact
        ? 'flex flex-col gap-2 border-0 bg-transparent px-0 py-0 sm:flex-row sm:items-center sm:justify-between'
        : mobileCompact ? 'flex items-center justify-between gap-3 px-4 py-4' : 'flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between'
        }`}
    >
      <div className="min-w-0">
        <p className="text-[16px] font-bold tracking-tight text-neutral-950">{label}</p>
        {description ? <p className="mt-1.5 text-sm font-medium leading-relaxed text-neutral-500">{description}</p> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        aria-disabled={disabled}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-[44px] w-[76px] shrink-0 items-center rounded-full border px-1.5 shadow-[inset_0_2px_4px_rgba(0,0,0,0.1)] transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'border-sky-400 bg-gradient-to-r from-sky-500 to-sky-400 shadow-[0_4px_12px_rgba(14,165,233,0.3)] ring-1 ring-sky-400/50' : 'border-neutral-300 bg-neutral-200'
          }`}
      >
        <span
          className={`inline-flex h-[32px] w-[32px] items-center justify-center rounded-full bg-white text-[10px] font-black uppercase tracking-[0.1em] shadow-[0_2px_8px_rgba(0,0,0,0.2)] transition-transform duration-300 ${checked ? 'translate-x-[32px] text-sky-500' : 'translate-x-0 text-neutral-400'
            }`}
        >
          {checked ? 'On' : 'Off'}
        </span>
      </button>
    </div>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="group grid min-w-0 gap-2 text-sm text-neutral-600">
      <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-neutral-600 transition-colors group-focus-within:text-sky-500">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={4}
        className="block min-h-[140px] w-full min-w-0 rounded-[24px] border border-black/5 bg-neutral-100/50 px-5 py-4 text-[15px] font-medium text-neutral-950 shadow-inner outline-none transition-all duration-300 placeholder:text-neutral-400 hover:bg-neutral-100/80 focus:border-sky-400 focus:bg-white focus:ring-4 focus:ring-sky-400/20 focus:shadow-md"
      />
    </label>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-[28px] border border-dashed border-black/10 bg-neutral-50 px-4 py-10 text-center text-sm text-neutral-500">
      {text}
    </div>
  );
}

function StatusBadge({ status }: { status: OrderStatus }) {
  const palette: Record<OrderStatus, string> = {
    PENDING: 'border-sky-200 bg-sky-50 text-sky-700',
    CONFIRMED: 'border-sky-200 bg-sky-50 text-sky-700',
    PREPARING: 'border-orange-200 bg-orange-50 text-orange-700',
    READY: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    PICKED_UP: 'border-teal-200 bg-teal-50 text-teal-700',
    IN_TRANSIT: 'border-cyan-200 bg-cyan-50 text-cyan-700',
    COMPLETED: 'border-teal-200 bg-teal-50 text-teal-700',
    DELIVERED: 'border-lime-200 bg-lime-50 text-lime-700',
    CANCELLED: 'border-neutral-200 bg-neutral-100 text-neutral-600',
    REJECTED: 'border-rose-200 bg-rose-50 text-rose-700',
  };

  return (
    <span className={`rounded-full border px-3 py-1.5 text-xs font-medium ${palette[status]}`}>
      {statusLabelMap[status]}
    </span>
  );
}


function ActionButton({
  tone,
  disabled = false,
  children,
  onClick,
}: {
  tone: 'primary' | 'danger' | 'warning' | 'success' | 'neutral';
  disabled?: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  const palette: Record<typeof tone, string> = {
    primary:
      'border-sky-400/50 bg-gradient-to-b from-sky-500 to-sky-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_10px_24px_-10px_rgba(14,165,233,0.65)] hover:from-sky-400 hover:to-sky-500',
    danger:
      'border-rose-400/50 bg-gradient-to-b from-rose-500 to-rose-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_10px_24px_-10px_rgba(244,63,94,0.65)] hover:from-rose-400 hover:to-rose-500',
    warning:
      'border-amber-300/70 bg-gradient-to-b from-amber-400 to-amber-500 text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_10px_24px_-10px_rgba(251,191,36,0.55)] hover:from-amber-300 hover:to-amber-400',
    success:
      'border-emerald-400/50 bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_10px_24px_-10px_rgba(16,185,129,0.65)] hover:from-emerald-400 hover:to-emerald-500',
    neutral:
      'border-slate-400/40 bg-gradient-to-b from-slate-700 to-slate-800 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_24px_-10px_rgba(51,65,85,0.6)] hover:from-slate-600 hover:to-slate-700',
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-tone={tone}
      className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border px-5 py-2 text-sm font-bold tracking-tight transition-all duration-200 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:border-black/5 disabled:bg-none disabled:bg-neutral-200 disabled:text-neutral-400 disabled:shadow-none disabled:active:scale-100 sm:w-auto ${palette[tone]}`}
    >
      {children}
    </button>
  );
}

const statusLabelMap: Record<OrderStatus, string> = {
  PENDING: 'Pendiente',
  CONFIRMED: 'Confirmado',
  PREPARING: 'En preparacion',
  READY: 'Listo',
  PICKED_UP: 'Recogido',
  IN_TRANSIT: 'En camino',
  COMPLETED: 'Recogido',
  DELIVERED: 'Entregado',
  CANCELLED: 'Cancelado',
  REJECTED: 'Rechazado',
};

const socketStatusCopy: Record<'idle' | 'connecting' | 'connected' | 'reconnecting', string> = {
  idle: 'Tiempo real inactivo.',
  connecting: 'Conectando tablero en tiempo real...',
  connected: 'Tablero en tiempo real activo.',
  reconnecting: 'Reconectando tablero en tiempo real...',
};

function buildLiveEventKey(
  eventName: (typeof liveEvents)[number],
  payload: { orderId?: string; orderReference?: string; customerName?: string; status?: string }
) {
  return [
    eventName,
    payload.orderId || 'order',
    payload.orderReference || 'reference',
    payload.status || 'status',
    payload.customerName || 'customer',
  ].join(':');
}

function buildRestaurantLiveMessage(
  eventName: (typeof liveEvents)[number],
  payload: { orderId?: string; orderReference?: string; customerName?: string; status?: string }
) {
  const orderLabel = payload.orderReference || payload.orderId || 'pedido activo';

  if (eventName === 'order:created') {
    return payload.customerName
      ? `Entró ${orderLabel} para ${payload.customerName}.`
      : `Entró ${orderLabel} y el tablero se resincronizó.`;
  }

  if (eventName === 'order:driver-accepted') {
    return `Un repartidor confirmó ${orderLabel}.`;
  }

  if (eventName === 'order:driver-rejected') {
    return `Se rechazó la asignación de ${orderLabel}; revisa la salida.`;
  }

  if (eventName === 'order:driver-auto-unassigned') {
    const driverName = (payload as any).driverName || 'El repartidor';
    return `${driverName} no aceptó ${orderLabel} a tiempo; se le desvinculó y quedó disponible para reasignar.`;
  }

  if (eventName === 'order:picked-up') {
    return `${orderLabel} ya fue recogido.`;
  }

  if (eventName === 'order:in-transit') {
    return `${orderLabel} ya va en camino.`;
  }

  if (eventName === 'order:no-drivers-available' as any) {
    return `No hay repartidores disponibles para ${orderLabel}.`;
  }

  if (eventName === 'order:driver-arrived-restaurant' as any) {
    const driverName = (payload as any).driverName || 'El repartidor';
    return `¡${driverName} llegó al restaurante para recoger ${orderLabel}!`;
  }

  if (eventName === 'order:queue-next') {
    return `Siguiente pedido activado. ${orderLabel} ahora está en turno.`;
  }

  if (eventName === 'order:schedule-accepted') {
    return `📅 El cliente aceptó la fecha programada de ${orderLabel}.`;
  }

  if (eventName === 'order:schedule-rejected') {
    return `❌ El cliente no aceptó la fecha programada de ${orderLabel}; el pedido fue cancelado.`;
  }

  return `${orderLabel} quedó entregado.`;
}


function getRestaurantActions(
  order: OrderItem,
  hasOwnDelivery: boolean,
  driverArrived?: boolean,
): Array<keyof typeof restaurantActionMap> {
  const status = order.status;
  if (status === 'PENDING') {
    return ['accept', 'reject'];
  }

  if (status === 'CONFIRMED') {
    return order.scheduledDeliveryAt && !order.scheduledDeliveryCustomerAcceptedAt ? [] : ['ready'];
  }
  if (status === 'PREPARING') {
    return ['ready'];
  }

  if (status === 'READY') {
    // El handover ("Confirmar entrega") solo se habilita cuando el repartidor
    // YA llegó al restaurante: es el momento en que entrega el PIN de
    // recolección. Sin llegada (solo "asignado") no debe ofrecerse.
    if (!hasOwnDelivery && order.driver && (driverArrived || order.driverArrivedAt)) {
      return ['handover'];
    }
  }

  if (status === 'IN_TRANSIT') {
    return hasOwnDelivery && order.fulfillmentType === 'DELIVERY' && !order.driver && !order.supportRestaurantId ? ['delivered'] : [];
  }

  return [];
}

function formatAddress(address?: OrderItem['address']) {
  return formatCustomerAddress(address);
}

function CustomerPhoneLine({ phone }: { phone?: string | null }) {
  const href = customerPhoneHref(phone);
  const label = formatCustomerPhone(phone);
  return <p><Phone aria-hidden="true" />{href ? <a href={href}>{label}</a> : <span>{label}</span>}</p>;
}

function formatIncomingOrderAddress(address?: OrderItem['address']) {
  if (!address) {
    return 'Direccion no disponible.';
  }

  return `${address.street} ${address.number}, ${address.neighborhood}`;
}

function buildRestaurantInitials(name: string) {
  const words = name
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 2);

  return words.map((word) => word[0]?.toUpperCase() || '').join('') || 'ST';
}

function countOrderProducts(order: OrderItem) {
  return order.items?.reduce((sum, item) => sum + item.quantity, 0) || 0;
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

type CustomerUser = {
  name?: string;
  lastName?: string;
};

function getCustomerFullName(user?: CustomerUser | null): string {
  return formatCustomerName(user);
}

function getCustomerInitials(user?: CustomerUser | null): string {
  const fullName = getCustomerFullName(user);
  if (!fullName) return 'CL';
  const parts = fullName.split(/\s+/).filter(Boolean).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() || '').join('') || 'CL';
}

function formatPhoneDigits(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('52')) {
    return digits.slice(2);
  }
  if (digits.length === 13 && digits.startsWith('52')) {
    return digits.slice(2);
  }
  if (digits.length > 10) {
    return digits.slice(-10);
  }
  return digits;
}

function formatWeight(grams: number): string {
  if (!Number.isFinite(grams) || grams <= 0) return '';
  const kg = grams / 1000;
  return kg >= 1 || Number.isInteger(kg)
    ? `${new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 }).format(kg)} kg`
    : `${grams} g`;
}

function weightToUnit(grams: string | number, unit: 'kg' | 'g'): string {
  if (grams === '') return '';
  const num = typeof grams === 'number' ? grams : Number(grams);
  if (!Number.isFinite(num)) return '';
  if (unit === 'kg') {
    const kg = num / 1000;
    return String(Number(kg.toFixed(3)));
  }
  return String(Math.round(num));
}

function decimalInput(value: string): string | null {
  const normalized = value.replace(',', '.');
  return /^\d*(?:\.\d*)?$/.test(normalized) ? normalized : null;
}

function unitToGrams(value: string, unit: 'kg' | 'g'): number | null {
  const cleaned = decimalInput(value.trim());
  if (!cleaned || cleaned === '.') return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  const grams = unit === 'kg' ? num * 1000 : num;
  const rounded = Math.round(grams);
  return rounded > 0 && Math.abs(grams - rounded) < 1e-7 ? rounded : null;
}


function formatDate(date: string) {
  return new Intl.DateTimeFormat('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(date));
}

function formatWeekday(date: Date) {
  return new Intl.DateTimeFormat('es-MX', { weekday: 'short' })
    .format(date)
    .replace('.', '')
    .slice(0, 3);
}

type ScheduleDayOption = {
  value: string;
  label: string;
  isToday: boolean;
};

function buildScheduleDayOptions(): ScheduleDayOption[] {
  const options: ScheduleDayOption[] = [];
  const today = new Date();

  for (let i = 0; i < 7; i++) {
    const day = new Date(today);
    day.setDate(today.getDate() + i);
    const value = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;

    if (i === 0) {
      options.push({ value, label: 'Hoy', isToday: true });
    } else if (i === 1) {
      options.push({ value, label: 'Mañana', isToday: false });
    } else {
      options.push({ value, label: formatWeekday(day), isToday: false });
    }
  }

  return options;
}

function formatScheduleTimeMask(prevValue: string, rawValue: string): string {
  const isBackspace = rawValue.length < prevValue.length;
  const prevDigits = prevValue.replace(/\D/g, '');
  const nextDigits = rawValue.replace(/\D/g, '');
  const digits = isBackspace ? prevDigits.slice(0, -1) : nextDigits.slice(0, 4);
  if (!digits) return '';

  const hour = digits.slice(0, 2).padStart(2, '0');
  const minute = digits.slice(2);
  return minute ? `${hour}:${minute}` : `${hour}:`;
}

function parseScheduleTime12h(time: string, meridiem: 'AM' | 'PM'): string | null {
  const match = time.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;

  let hour24 = hour;
  if (meridiem === 'PM' && hour !== 12) hour24 = hour + 12;
  if (meridiem === 'AM' && hour === 12) hour24 = 0;

  return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function buildScheduledDeliveryDate(date: string, time: string, meridiem: 'AM' | 'PM'): Date | null {
  const time24 = parseScheduleTime12h(time, meridiem);
  if (!time24) return null;
  const scheduled = new Date(`${date}T${time24}`);
  return Number.isNaN(scheduled.getTime()) ? null : scheduled;
}

function formatCountdown(remainingMs: number) {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// Countdown aislado del countdown del modal: mantiene su propio timer para que
// re-renderizar cada segundo no redibuje toda la página del panel.
function IncomingOrderCountdown({ createdAt, windowMs }: { createdAt: string; windowMs: number }) {
  const [remainingMs, setRemainingMs] = useState<number>(() => {
    const createdMs = new Date(createdAt).getTime();
    if (!Number.isFinite(createdMs)) return windowMs;
    return Math.max(0, createdMs + windowMs - Date.now());
  });

  useEffect(() => {
    const update = () => {
      const started = new Date(createdAt).getTime();
      setRemainingMs(Number.isFinite(started) ? Math.max(0, started + windowMs - Date.now()) : 0);
    };
    update();
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [createdAt, windowMs]);

  const urgent = remainingMs <= 30000 && remainingMs > 0;
  const expired = remainingMs <= 0;

  return (
    <div
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 ${
        expired
          ? 'border-neutral-200 bg-neutral-100'
          : urgent
            ? 'border-red-200 bg-red-50 animate-pulse'
            : 'border-rose-100 bg-rose-50'
      }`}
    >
      <svg className={`h-4 w-4 ${expired ? 'text-neutral-400' : urgent ? 'text-red-600' : 'text-rose-600'}`} viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <circle cx="12" cy="12" r="8" strokeWidth={1.7} />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M12 7v5l3 2" />
      </svg>
      <div className="flex items-center gap-1.5">
        <p className={`text-xs font-medium ${expired ? 'text-neutral-400' : urgent ? 'text-red-600' : 'text-rose-600'}`}>
          {expired ? 'Vencido' : 'Expira en'}
        </p>
        <p className={`text-sm font-bold tabular-nums ${expired ? 'text-neutral-500' : urgent ? 'text-red-700' : 'text-rose-700'}`}>
          {formatCountdown(remainingMs)}
        </p>
      </div>
    </div>
  );
}

function getPreparationRemainingMs(order: OrderItem, nowMs: number) {
  if (!order.preparationDeadlineAt) {
    return null;
  }

  return new Date(order.preparationDeadlineAt).getTime() - nowMs;
}

function isPreparationTimeUrgent(order: OrderItem, nowMs: number) {
  const remainingMs = getPreparationRemainingMs(order, nowMs);
  return typeof remainingMs === 'number' && remainingMs <= 2 * 60 * 1000;
}

// En pedidos programados la cuenta regresiva de preparación no debe mostrarse
// hasta que falte (aprox.) el tiempo de preparación para la entrega; antes de
// eso solo es ruido visual (chips gigantes tipo "1539:34 restantes").
function isPrepCountdownRelevant(order: OrderItem, nowMs: number) {
  if (!order.scheduledDeliveryAt) return true;
  const prepMs = (order.preparationTimeMinutes || 0) * 60 * 1000;
  // Colchón de 30 min para anticipar la preparación antes de la ventana.
  return new Date(order.scheduledDeliveryAt).getTime() - nowMs <= prepMs + 30 * 60 * 1000;
}

function calculateEstimatedArrivalPreview(
  preparationTimeMinutes: PreparationPresetMinutes,
  deliveryWindowMinutes: number
) {
  return new Date(Date.now() + (preparationTimeMinutes + Math.max(deliveryWindowMinutes, 0)) * 60 * 1000);
}

async function persistUploadedImageSource(params: {
  transport?: RestaurantAuthenticatedTransport;
  apiBase: string;
  token: string;
  source: string;
  kind: 'restaurant-cover' | 'restaurant-logo' | 'product-image';
  fallbackMessage: string;
}) {
  if (!params.source.startsWith('data:')) {
    return params.source;
  }

  if (params.transport) {
    try {
      const payload = await restaurantAuthenticatedJson<{ data: { url: string } }>(params.transport, {
        apiBase: params.apiBase,
        path: '/uploads/images',
        options: { method: 'POST', body: JSON.stringify({ kind: params.kind, source: params.source }) },
        fallbackMessage: params.fallbackMessage,
      });
      return payload.data.url;
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === 'MEDIA_PROVIDER_NOT_CONFIGURED') return params.source;
      throw error;
    }
  }

  const uploaded = await uploadMediaAsset({
    apiBase: params.apiBase,
    token: params.token,
    kind: params.kind,
    source: params.source,
    fallbackMessage: params.fallbackMessage,
    fallbackToSource: true,
  });

  return uploaded.url;
}

function isCurrentlyWithinOperatingHours(operatingHours?: any[]) {
  if (!operatingHours || operatingHours.length === 0) {
    return true;
  }

  const now = new Date();
  const dayOfWeek = now.getDay();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const toMinutes = (time?: string) => {
    if (!time) return NaN;
    const [h, m] = String(time).split(':').map(Number);
    return h * 60 + m;
  };

  const isWithinRange = (schedule: any) => {
    const openMinutes = toMinutes(schedule.openTime);
    const closeMinutes = toMinutes(schedule.closeTime);
    if (openMinutes === closeMinutes) {
      return false;
    }
    if (closeMinutes < openMinutes) {
      return currentMinutes >= openMinutes || currentMinutes < closeMinutes;
    }
    return currentMinutes >= openMinutes && currentMinutes < closeMinutes;
  };

  for (const block of operatingHours) {
    if (block.dayOfWeek !== dayOfWeek || block.isClosed) continue;
    if (isWithinRange(block)) {
      return true;
    }
  }

  const yesterdayDay = (dayOfWeek + 6) % 7;
  for (const block of operatingHours) {
    if (block.dayOfWeek !== yesterdayDay || block.isClosed) continue;
    if (
      toMinutes(block.closeTime) < toMinutes(block.openTime) &&
      currentMinutes < toMinutes(block.closeTime)
    ) {
      return true;
    }
  }

  return false;
}

function getRestaurantOperationalStatusLabel(status?: string, isAcceptingOrders?: boolean, isPaused?: boolean, isWithinHours = true) {
  if (status === 'ACTIVE') {
    if (typeof isPaused !== 'boolean' || typeof isAcceptingOrders !== 'boolean') {
      return 'Estado operativo no disponible';
    }
    if (isPaused) return 'Negocio pausado';
    if (!isAcceptingOrders) return 'Negocio cerrado';
    return isWithinHours ? 'Negocio abierto' : 'Cerrado (fuera de horario)';
  }

  if (status === 'SUSPENDED') {
    return 'Negocio suspendido';
  }

  if (status === 'DELETED') {
    return 'Negocio eliminado';
  }

  return 'Estado no disponible';
}

function getImageValidationMessage(value: string, kind: 'cover' | 'logo' | 'product') {
  if (!value) {
    return '';
  }

  if (value.startsWith('data:')) {
    return /^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(value)
      ? ''
      : kind === 'cover'
        ? 'La portada debe ser una imagen valida en formato data URL.'
        : kind === 'logo'
          ? 'El logo debe ser una imagen valida en formato data URL.'
          : 'La imagen del producto debe ser una imagen valida en formato data URL.';
  }

  try {
    const parsedUrl = new URL(value);

    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return kind === 'cover'
        ? 'La portada debe usar una URL http(s) o una imagen cargada desde tu equipo.'
        : kind === 'logo'
          ? 'El logo debe usar una URL http(s) o una imagen cargada desde tu equipo.'
          : 'La imagen del producto debe usar una URL http(s) o una imagen cargada desde tu equipo.';
    }

    return '';
  } catch {
    return kind === 'cover'
      ? 'Pega una URL valida o sube una imagen desde tu equipo.'
      : kind === 'logo'
        ? 'Pega una URL valida o sube una imagen desde tu equipo para el logo.'
        : 'Pega una URL valida o sube una imagen desde tu equipo para el producto.';
  }
}

async function ensureImageSourceCanLoad(source: string, kind: 'cover' | 'logo' | 'product') {
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(
        new Error(
          kind === 'cover'
            ? 'No se pudo verificar la portada. Revisa la URL o intenta con otra imagen.'
            : kind === 'logo'
              ? 'No se pudo verificar el logo. Revisa la URL o intenta con otra imagen.'
              : 'No se pudo verificar la imagen del producto. Revisa la URL o intenta con otra imagen.'
        )
      );
    }, 8000);

    function cleanup() {
      window.clearTimeout(timeoutId);
      image.onload = null;
      image.onerror = null;
    }

    image.onload = () => {
      cleanup();
      resolve();
    };
    image.onerror = () => {
      cleanup();
      reject(
        new Error(
          kind === 'cover'
            ? 'La URL no devuelve una imagen valida para la portada.'
            : kind === 'logo'
              ? 'La URL no devuelve una imagen valida para el logo.'
              : 'La URL no devuelve una imagen valida para el producto.'
        )
      );
    };
    image.src = source;
  });
}

interface CountdownTextProps {
  order: OrderItem;
  className?: string;
}

const CountdownText = memo(function CountdownText({ order, className = "" }: CountdownTextProps) {
  const now = useSharedClock();

  const remainingMs = getPreparationRemainingMs(order, now);

  if (remainingMs === null) {
    return (
      <span className={className}>
        {order.preparationTimeMinutes ? `${order.preparationTimeMinutes} min estimados` : 'Tiempo por definir'}
      </span>
    );
  }

  const isUrgent = remainingMs <= 2 * 60 * 1000;
  const isExpired = remainingMs <= 0;

  const textClass = isUrgent ? 'text-amber-600 font-bold' : '';

  if (isExpired) {
    const overdueMin = Math.max(1, Math.round(Math.abs(remainingMs) / 60000));
    return (
      <span className={className}>
        Atrasado {overdueMin} min
      </span>
    );
  }

  return (
    <span className={`${textClass} ${className}`}>
      {formatCountdown(remainingMs)} restantes
    </span>
  );
});

function ComandaProductImage({ image, name }: { image?: string | null; name?: string }) {
  const [failed, setFailed] = useState(false);
  if (!image || failed) return <Package aria-hidden="true" />;
  return <img src={image} alt={name ? `Imagen de ${name}` : ''} loading="lazy" onError={() => setFailed(true)} />;
}

function TicketReading({ order, prepCountdown }: { order: OrderItem; prepCountdown?: React.ReactNode }) {
  const isCompleted = ['DELIVERED', 'COMPLETED'].includes(order.status);
  const stepLabels = ['Preparación', 'Lista', order.fulfillmentType === 'PICKUP' ? 'Recogida' : 'En entrega', 'Completada'];
  const currentStep = ['PENDING', 'CONFIRMED', 'PREPARING'].includes(order.status) ? 0 : order.status === 'READY' ? 1 : ['PICKED_UP', 'IN_TRANSIT'].includes(order.status) ? 2 : isCompleted ? stepLabels.length : 3;
  const customerNote = parseStoreNotes(order.notes);
  return <>
    <div className="wl-comanda-customer">
      <div className="wl-comanda-customer-info">
        <p><User aria-hidden="true" /><strong>{getCustomerFullName(order.customer?.user) || 'Cliente'}</strong></p>
        <CustomerPhoneLine phone={order.customer?.user?.phone} />
        {order.fulfillmentType === 'DELIVERY' && <p><MapPin aria-hidden="true" /><span>{formatAddress(order.address)}</span></p>}
      </div>
      {prepCountdown}
    </div>
    {!['CANCELLED', 'REJECTED'].includes(order.status) && <div className="wl-comanda-progress" aria-label="Progreso del pedido">{stepLabels.map((label, index) => <div key={label} className={index < currentStep ? 'is-done' : index === currentStep ? 'is-current' : ''} aria-current={index === currentStep ? 'step' : undefined}><span>{index < currentStep ? <Check aria-hidden="true" /> : index === currentStep ? <i aria-hidden="true" /> : null}</span><small>{label}</small></div>)}</div>}
    {isCompleted && <div className="wl-comanda-stamp-area"><span className="wl-comanda-stamp"><Check aria-hidden="true" />Pedido entregado</span></div>}
    <div className="wl-comanda-products">
      <div className="wl-comanda-section-head"><h3>Productos</h3><span className="wl-comanda-count">{order.items?.length || 0}</span></div>
      <div className="wl-comanda-product-list">
        {(order.items || []).map((item) => <div className="wl-comanda-product" key={item.id}>
          <span className="wl-order-thumb wl-comanda-product-thumb"><ComandaProductImage image={item.product?.image} name={item.product?.name} /></span>
          <div className="wl-comanda-product-info">
            <strong>{item.product?.name || 'Producto'}{item.weightG ? ` (${item.weightG} g)` : ''}</strong>
            {item.options?.length ? <p className="wl-comanda-product-options">{item.options.map(option => option.name).join(' · ')}</p> : null}
            {item.specialInstructions && <p className="wl-comanda-product-note">{item.specialInstructions}</p>}
          </div>
          <div className="wl-comanda-product-price">
            <span className="wl-comanda-product-qty">×{item.quantity}</span>
            {item.unitPrice != null && <strong>{formatCurrency(Number(item.unitPrice) * item.quantity)}</strong>}
          </div>
        </div>)}
      </div>
    </div>
    {customerNote && <div className="wl-comanda-note"><strong>Nota del cliente</strong><p>{customerNote}</p></div>}
  </>;
}

function HistoryTicketReading({ order }: { order: OrderItem }) {
  const paymentMethod: Record<string, string> = {
    CASH: 'Efectivo', CREDIT_CARD: 'Tarjeta',
  };
  const paymentStatus: Record<string, string> = {
    PENDING: 'Pendiente', COMPLETED: 'Pagado', FAILED: 'Fallido',
  };
  const deliveryLabel = order.fulfillmentType === 'PICKUP' ? 'Para recoger' : order.fulfillmentType === 'DELIVERY' ? 'A domicilio' : 'No indicado';
  const paymentLabel = order.paymentMethod ? paymentMethod[order.paymentMethod] || 'Otro' : 'No indicado';
  const paymentStatusLabel = order.paymentStatus ? paymentStatus[order.paymentStatus] || order.paymentStatus : 'Estado no indicado';
  return <>
    <p className="wl-comanda-notice"><Info aria-hidden="true" /><span>Los nombres de productos y los datos de contacto o dirección pueden reflejar información actual.</span></p>
    <TicketReading order={order} />
    <section className="wl-comanda-summary" aria-label="Resumen del pedido">
      <h3>Resumen del pedido</h3>
      <div className="wl-comanda-summary-grid">
        <div className="wl-comanda-summary-item">
          <span className="wl-comanda-summary-icon">{order.fulfillmentType === 'PICKUP' ? <Store aria-hidden="true" /> : <Truck aria-hidden="true" />}</span>
          <div><small>Tipo de entrega</small><strong>{deliveryLabel}</strong></div>
        </div>
        <div className="wl-comanda-summary-item">
          <span className="wl-comanda-summary-icon">{order.paymentMethod === 'CASH' ? <Banknote aria-hidden="true" /> : <CreditCard aria-hidden="true" />}</span>
          <div><small>Pago</small><strong>{paymentLabel}</strong><span className={`wl-comanda-pay-status${order.paymentStatus === 'COMPLETED' ? ' is-paid' : ''}`}>{paymentStatusLabel}</span></div>
        </div>
      </div>
      <dl className="wl-comanda-costs">
        {order.subtotal != null && <div><dt>Subtotal</dt><dd>{formatCurrency(order.subtotal)}</dd></div>}
        {order.taxAmount != null && <div><dt>Impuestos</dt><dd>{formatCurrency(order.taxAmount)}</dd></div>}
        {order.serviceFee != null && <div><dt>Servicio</dt><dd>{formatCurrency(order.serviceFee)}</dd></div>}
        {order.fulfillmentType === 'DELIVERY' && order.deliveryFee != null && <div><dt>Envío</dt><dd>{formatCurrency(order.deliveryFee)}</dd></div>}
        {order.promoDiscountAmount != null && order.promoDiscountAmount > 0 && <div className="is-discount"><dt>Descuento{order.promoCode ? ` (${order.promoCode})` : ''}</dt><dd>−{formatCurrency(order.promoDiscountAmount)}</dd></div>}
      </dl>
      {order.cancellationReason && <p className="wl-comanda-cancel-reason"><strong>Motivo de cancelación</strong><span>{order.cancellationReason}</span></p>}
    </section>
  </>;
}

const OrdersSection = memo(function OrdersSection(props: { onPrintTicket: (order: OrderItem) => Promise<void>; isPrintingTicket: boolean; [key: string]: any }) {
  const authenticatedTransport = useRestaurantAuthenticatedTransport();
  const captureSessionGuard = props.captureSessionGuard as () => () => boolean;
  const { onPrintTicket, isPrintingTicket } = props;
  const { activeActionKey, apiBase, driverArrivedOrders, driverContactOpen, hasCarriedOverActiveOrders, lastFailedAction, loading, openAcceptOrderPrompt, orderModalId, orderSearchTerm, orderSyncError, ordersFulfillment, ordersPeriod, ordersQuickFilter, ordersSearch, periodOrders, profile, profileLoadState, pushToast, refreshOrders, refreshingOrders, retryLastFailedAction, runOrderAction, selectedStatus, sessionUser, setActiveQrCodeData, setActiveTicketTab, setDriverContactOpen, setEmergencyConfirmed, setEmergencyDeliveryOrderId, setEmergencyReason, setHandoverPromptOrderId, selectedOrderForTicket, activeTicketTab, renderTicketChat, onCancelOrder, setOrdersFulfillment, setOrdersPeriod, setOrdersQuickFilter, setOrdersSearch, setPickupConfirmAttemptsLeft, setPickupConfirmError, setPickupConfirmOrderId, setPickupConfirmPinInput, setSelectedOrderForEtaExtension, setSelectedOrderForTicket, setSelectedStatus, setUnassignConfirmOrderId, supportAliadoNamesByOrder, supportCountdownNow, supportNotifyByOrder, token, unreadMessagesMap, visibleOrders } = props;
  const kitchenClockNow = useSharedClock();
  const [ordersView, setOrdersView] = useState<'current' | 'history'>('current');
  const assignment = useTicketDeliveryAssignment(apiBase, token, orderModalId ?? null);
  const { state: orderAssignments, refresh: refreshAssignments, previousAssignments } = useOrderAssignments(apiBase, token, !!profile?.hasOwnDelivery && ordersView === 'current');
  const [choiceOrderId, setChoiceOrderId] = useState<string | null>(null);
  const [assignOrderId, setAssignOrderId] = useState<string | null>(null);
  const [rejectPromptOrderId, setRejectPromptOrderId] = useState<string | null>(null);
  const [checkingQr, setCheckingQr] = useState(false);
  const qrFlight = useRef(false);
  const choiceEpoch = useRef(0);
  const choiceOrder = periodOrders.find((order: OrderItem) => order.id === choiceOrderId) || (selectedOrderForTicket?.id === choiceOrderId ? selectedOrderForTicket : null);
  const assignOrder = periodOrders.find((order: OrderItem) => order.id === assignOrderId) || (selectedOrderForTicket?.id === assignOrderId ? selectedOrderForTicket : null);
  const rejectPromptOrder = periodOrders.find((order: OrderItem) => order.id === rejectPromptOrderId)
    || visibleOrders.find((order: OrderItem) => order.id === rejectPromptOrderId)
    || (selectedOrderForTicket?.id === rejectPromptOrderId ? selectedOrderForTicket : null);
  const { uncertainAssignments, setUncertainAssignments, onGenerateAssignmentQr, onRefreshAssignmentOrders } = props;
  const choiceQr = choiceOrder ? deliveryQrAvailability({
    order: choiceOrder,
    state: orderAssignments,
    uncertain: uncertainAssignments[choiceOrder.id],
    ticketState: assignment.result.state,
    ticketAssignment: assignment.result.state === 'ready' ? assignment.result.assignment : null,
  }) : null;
  const [reassign, setReassign] = useState<{ orderId: string; observed: DeliveryAssignment } | null>(null);
  const [release, setRelease] = useState<{ orderId: string; observed: DeliveryAssignment } | null>(null);
  const reassignOrder = periodOrders.find((order: OrderItem) => order.id === reassign?.orderId) || (selectedOrderForTicket?.id === reassign?.orderId ? selectedOrderForTicket : null);
  const releaseOrder = periodOrders.find((order: OrderItem) => order.id === release?.orderId) || (selectedOrderForTicket?.id === release?.orderId ? selectedOrderForTicket : null);
  const capability = useReassignCapability(apiBase, token, profile?.id, !!profile?.hasOwnDelivery && ordersView === 'current', refreshAssignments, onRefreshAssignmentOrders);
  const releaseCapability = useReassignCapability(apiBase, token, profile?.id, !!profile?.hasOwnDelivery && ordersView === 'current', refreshAssignments, onRefreshAssignmentOrders, 'release');
   useEffect(() => { incrementRef(choiceEpoch); setChoiceOrderId(null); setAssignOrderId(null); return () => { incrementRef(choiceEpoch); }; }, [apiBase, token, profile?.id, ordersView, orderModalId]);
  useEffect(() => { setReassign(null); }, [apiBase, token, profile?.id, ordersView, orderModalId]);
  useEffect(() => { setRelease(null); }, [apiBase, token, profile?.id, ordersView, orderModalId]);
  const periodLabel = ordersPeriod === 'today' ? 'hoy' : ordersPeriod === 'week' ? 'esta semana' : 'este mes';
  const quickFilterLabel = ordersQuickFilter === 'ALL' ? null : orderQuickFilterLabels[ordersQuickFilter as Exclude<OrdersQuickFilter, 'ALL'>];
  const statusFilterLabel = orderStatusOptions.find((option) => option.value === selectedStatus)?.label || 'Activas';
  const fulfillmentFilterLabel = ordersFulfillment === 'PICKUP' ? 'Para recoger' : ordersFulfillment === 'DELIVERY' ? 'A domicilio' : 'Todos los tipos';
  const hasListFilters = Boolean(orderSearchTerm) || ordersFulfillment !== 'ALL' || Boolean(quickFilterLabel);
  const listSummary = [
    `${visibleOrders.length} ${visibleOrders.length === 1 ? 'pedido' : 'pedidos'}`,
    `Estado: ${statusFilterLabel}`,
    ...(quickFilterLabel ? [`Vista: ${quickFilterLabel}`] : []),
    ...(ordersFulfillment !== 'ALL' ? [`Tipo: ${fulfillmentFilterLabel}`] : []),
    ...(orderSearchTerm ? [`Búsqueda: “${ordersSearch.trim()}”`] : []),
  ].join(' · ');
  const statValue = (statuses: readonly string[]) => (
    profileLoadState === 'ready' && (!orderSyncError || periodOrders.length > 0)
      ? periodOrders.filter((order: any) => statuses.includes(order.status)).length
      : '—'
  );
  const completedCount = profileLoadState === 'ready'
    ? periodOrders.filter((order: any) => (completedOrderStatuses as readonly string[]).includes(order.status)).length
    : 0;
  const activeStatCards = [
    { filter: 'PREPARING' as const, label: 'Por preparar', hint: 'Pendientes o en cocina', statuses: orderQuickFilterStatuses.PREPARING, Icon: ChefHat, tone: 'preparing' },
    { filter: 'READY' as const, label: 'Listas', hint: 'Para entregar o recoger', statuses: orderQuickFilterStatuses.READY, Icon: Package, tone: 'ready' },
    { filter: 'DELIVERY' as const, label: 'En entrega', hint: 'Repartidor en ruta', statuses: orderQuickFilterStatuses.DELIVERY, Icon: Bike, tone: 'delivery' },
  ];
  const completedStatCard = {
    filter: 'DONE' as const,
    label: 'Completadas',
    hint: `Entregadas o recogidas ${periodLabel}`,
    statuses: completedOrderStatuses as readonly string[],
    Icon: Check,
    tone: 'done',
  };
  const isStatActive = (filter: 'PREPARING' | 'READY' | 'DELIVERY' | 'DONE') => (
    filter === 'DONE'
      ? selectedStatus === 'DELIVERED'
      : selectedStatus === 'ACTIVE' && ordersQuickFilter === filter
  );
  const selectStatFilter = (filter: 'PREPARING' | 'READY' | 'DELIVERY' | 'DONE') => {
    if (filter === 'DONE') {
      setOrdersQuickFilter('ALL');
      setSelectedStatus(selectedStatus === 'DELIVERED' ? 'ACTIVE' : 'DELIVERED');
      return;
    }
    if (selectedStatus === 'ACTIVE' && ordersQuickFilter === filter) {
      setOrdersQuickFilter('ALL');
      return;
    }
    setSelectedStatus('ACTIVE');
    setOrdersQuickFilter(filter);
  };
  const clearListFilters = () => {
    setOrdersSearch('');
    setOrdersFulfillment('ALL');
    setOrdersQuickFilter('ALL');
  };
  return (
                   <section className="wl-orders" aria-labelledby="orders-title">
                    {choiceOrder && <DeliveryAssignmentChoice qrBusy={checkingQr || Boolean(activeActionKey)} onClose={() => { if (!checkingQr && !activeActionKey) setChoiceOrderId(null); }}
                      qrAvailable={choiceQr?.available ?? false}
                      showQrOption={choiceQr?.showOption ?? false}
                      qrUnavailableReason={choiceQr?.reason ?? null}
                      onChooseDriver={() => { if (!qrFlight.current && canAssignDriver(choiceOrder, orderAssignments, uncertainAssignments[choiceOrder.id])) { setChoiceOrderId(null); setAssignOrderId(choiceOrder.id); } }}
                      onGenerateQr={() => { if (qrFlight.current || !choiceQr?.available) return;
                        const isSessionCurrent = captureSessionGuard();
                        if (!isSessionCurrent()) return;
                        qrFlight.current = true; setCheckingQr(true);
                        const epoch = choiceEpoch.current;
                        void (async () => { try {
                          const [data, updated] = await Promise.all([refreshAssignments(), onRefreshAssignmentOrders()]);
                          if (epoch !== choiceEpoch.current || !isSessionCurrent()) return;
                          if (!data || !updated || data[choiceOrder.id]) { pushToast('error', 'No se pudo verificar', 'Actualiza el pedido y sus asignaciones antes de continuar.'); return; }
                          setChoiceOrderId(null); await onGenerateAssignmentQr(choiceOrder.id, () => epoch === choiceEpoch.current && isSessionCurrent());
                        } finally { qrFlight.current = false; if (isSessionCurrent()) setCheckingQr(false); } })();
                      }} />}
                    {assignOrder && <AssignDriver apiBase={apiBase} token={token} order={assignOrder}
                      canSubmit={assignOrder.restaurantId === profile?.id && canAssignDriver(assignOrder, orderAssignments, uncertainAssignments[assignOrder.id])}
                      onClose={() => setAssignOrderId(null)} onRefresh={async () => { const [data, updated] = await Promise.all([refreshAssignments(), onRefreshAssignmentOrders()]); return updated ? data : null; }}
                      onOutcome={() => setUncertainAssignments((current: Record<string, boolean>) => ({ ...current, [assignOrder.id]: true }))}
                      onConfirmed={() => setUncertainAssignments((current: Record<string, boolean>) => { const next = { ...current }; delete next[assignOrder.id]; return next; })} />}
                    {reassign && reassignOrder && <ReassignDriver apiBase={apiBase} token={token} order={reassignOrder} observed={reassign.observed}
                      canSubmit={capability.enabled && reassignOrder.restaurantId === profile?.id && canReassignDriver(reassignOrder, orderAssignments, uncertainAssignments[reassignOrder.id]) && orderAssignments.state === 'ready' && orderAssignments.assignments[reassignOrder.id]?.claimVersion === reassign.observed.claimVersion}
                      onClose={() => setReassign(null)} onRefresh={async () => { const [data, updated] = await Promise.all([refreshAssignments(), onRefreshAssignmentOrders()]); assignment.retry(); return updated ? data : null; }}
                      onConflictRefresh={capability.refreshAfterConflict}
                      onUncertain={() => setUncertainAssignments((current: Record<string, boolean>) => ({ ...current, [reassignOrder.id]: true }))}
                      onConfirmed={() => setUncertainAssignments((current: Record<string, boolean>) => { const next = { ...current }; delete next[reassignOrder.id]; return next; })}
                      onUnavailable={capability.markUnavailable} />}
                    {release && releaseOrder && <ReleaseDriver apiBase={apiBase} token={token} order={releaseOrder} observed={release.observed}
                      canSubmit={releaseCapability.enabled && releaseOrder.restaurantId === profile?.id && canReassignDriver(releaseOrder, orderAssignments, uncertainAssignments[releaseOrder.id]) && orderAssignments.state === 'ready' && orderAssignments.assignments[releaseOrder.id]?.claimVersion === release.observed.claimVersion}
                      onClose={() => setRelease(null)} onRefresh={async () => { const [data, updated] = await Promise.all([refreshAssignments(), onRefreshAssignmentOrders()]); assignment.retry(); return updated ? data : null; }}
                      onConflictRefresh={releaseCapability.refreshAfterConflict}
                      onUncertain={() => setUncertainAssignments((current: Record<string, boolean>) => ({ ...current, [releaseOrder.id]: true }))}
                      onConfirmed={() => setUncertainAssignments((current: Record<string, boolean>) => { const next = { ...current }; delete next[releaseOrder.id]; return next; })}
                      onUnavailable={releaseCapability.markUnavailable} />}
                    <header className="wl-orders-heading">
                      <div className="wl-orders-heading-copy"><span className="wl-orders-heading-icon"><ClipboardList aria-hidden="true" /></span><div><h1 id="orders-title">Centro de pedidos</h1><p>Tu operación, de un vistazo.</p></div></div>
                      <nav aria-label="Vistas de órdenes" className="wl-orders-view-switch">
                        <button type="button" aria-pressed={ordersView === 'current'} onClick={() => setOrdersView('current')}>En curso</button>
                        <button type="button" aria-pressed={ordersView === 'history'} onClick={() => { setSelectedOrderForTicket(null); setActiveTicketTab('comanda'); setOrdersView('history'); }}>Historial</button>
                      </nav>
                    </header>
                    {ordersView === 'history' ? <OrderHistory<OrderItem> apiBase={apiBase} token={token} renderDetail={order => <HistoryTicketReading order={order} />} /> : <>
                    <div className="wl-orders-controls">
                    <div className="wl-orders-overview-head">
                      <div className="wl-orders-overview-title">
                        <strong className="wl-orders-overview-eyebrow">Resumen de pedidos</strong>
                        <span className="wl-orders-overview-subtitle">Toca un contador para filtrar la lista · Los activos se muestran siempre</span>
                      </div>
                    </div>
                    <div className="wl-orders-overview-groups">
                      <section className="wl-orders-group" aria-label="Pedidos en curso ahora">
                        <div className="wl-orders-group-head">
                          <div className="wl-orders-group-title-wrap">
                            <span className="wl-orders-group-title">En curso ahora</span>
                            <span className="wl-orders-group-note">Siempre visibles</span>
                          </div>
                        </div>
                        <div className="wl-orders-overview wl-orders-overview--active" aria-label="Pedidos en curso por estado">
                          {activeStatCards.map(({ filter, label, hint, statuses, Icon, tone }) => {
                            const active = isStatActive(filter);
                            const value = statValue(statuses);
                            return (
                              <button
                                key={label}
                                type="button"
                                aria-pressed={active}
                                aria-label={`${label}: ${value} (${hint}). ${active ? 'Filtro activo' : 'Tocar para filtrar la lista'}`}
                                onClick={() => selectStatFilter(filter)}
                                className={`wl-orders-stat wl-orders-stat--${tone}${active ? ' is-active' : ''}`}
                              >
                                <div className="wl-orders-stat-head">
                                  <span className="wl-orders-stat-label-wrap">
                                    <span className="wl-orders-stat-label">{label}</span>
                                    <span className="wl-orders-stat-caption">{hint}</span>
                                  </span>
                                  <span className="wl-orders-stat-icon" aria-hidden="true"><Icon /></span>
                                </div>
                                <strong>{value}</strong>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                      <section className="wl-orders-group wl-orders-group--closed" aria-label="Pedidos completados en el periodo">
                        <div className="wl-orders-group-head">
                          <div className="wl-orders-group-title-wrap">
                            <span className="wl-orders-group-title">Completadas en el periodo</span>
                          </div>
                          <div className="wl-orders-period-switch" role="group" aria-label="Periodo para pedidos completados">
                            {[
                              { value: 'today', label: 'Hoy' },
                              { value: 'week', label: 'Esta semana' },
                              { value: 'month', label: 'Este mes' },
                            ].map((option) => (
                              <button
                                key={option.value}
                                type="button"
                                aria-pressed={ordersPeriod === option.value}
                                onClick={() => setOrdersPeriod(option.value as 'today' | 'week' | 'month')}
                              >
                                {option.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="wl-orders-overview wl-orders-overview--closed" aria-label="Pedidos completados">
                          {(() => {
                            const active = isStatActive(completedStatCard.filter);
                            const value = statValue(completedStatCard.statuses);
                            const Icon = completedStatCard.Icon;
                            return (
                              <button
                                type="button"
                                aria-pressed={active}
                                aria-label={`${completedStatCard.label}: ${value} (${completedStatCard.hint}). ${active ? 'Filtro activo' : 'Tocar para filtrar la lista'}`}
                                onClick={() => selectStatFilter(completedStatCard.filter)}
                                className={`wl-orders-stat wl-orders-stat--${completedStatCard.tone}${active ? ' is-active' : ''}`}
                              >
                                <div className="wl-orders-stat-head">
                                  <span className="wl-orders-stat-label-wrap">
                                    <span className="wl-orders-stat-label">{completedStatCard.label}</span>
                                    <span className="wl-orders-stat-caption">{completedStatCard.hint}</span>
                                  </span>
                                  <span className="wl-orders-stat-icon" aria-hidden="true"><Icon /></span>
                                </div>
                                <strong>{value}</strong>
                              </button>
                            );
                          })()}
                        </div>
                      </section>
                    </div>
                    <p className="wl-orders-overview-note wl-orders-controls-note">
                      <Info aria-hidden="true" />
                      <span>Las completadas se cuentan por la fecha en que se entregaron o recogieron: {periodLabel}.{hasCarriedOverActiveOrders ? ' Hay pedidos activos de días anteriores incluidos.' : ''}{orderSyncError ? ' Los datos podrían estar desactualizados.' : ''}</span>
                    </p>
                    {lastFailedAction ? (
                      <div className="mb-4 rounded-[28px] border border-rose-100 bg-rose-50 p-4">
                        <p className="text-sm font-semibold text-rose-800">Ultima accion fallida: {lastFailedAction.label}</p>
                        <p className="mt-1 text-sm text-rose-700">
                          Puedes reintentarlo sin recargar el tablero.
                        </p>
                        <button
                          type="button"
                          onClick={() => void retryLastFailedAction()}
                          disabled={Boolean(activeActionKey)}
                          className="mt-3 rounded-full bg-neutral-950 px-4 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
                        >
                          Reintentar ultima accion
                        </button>
                      </div>
                    ) : null}
                    <div className="wl-orders-toolbar">
                      <div className="wl-orders-toolbar-head">
                        <div className="wl-orders-toolbar-title">
                          <span className="wl-orders-toolbar-icon" aria-hidden="true"><SlidersHorizontal /></span>
                          <span>Filtrar lista de pedidos</span>
                        </div>
                        <div className="wl-orders-toolbar-actions">
                          {selectedStatus !== 'ACTIVE' ? (
                            <button
                              type="button"
                              onClick={() => { setSelectedStatus('ACTIVE'); setOrdersQuickFilter('ALL'); }}
                              className="wl-orders-refresh wl-orders-active"
                            >
                              <RotateCcw aria-hidden="true" />
                              <span>Ver órdenes activas</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => void refreshOrders()}
                            disabled={refreshingOrders || !sessionUser}
                            className="wl-orders-refresh wl-orders-refresh-main"
                          >
                            <RefreshCw aria-hidden="true" className={refreshingOrders ? 'motion-safe:animate-spin' : ''} />
                            <span>{refreshingOrders ? 'Sincronizando…' : 'Actualizar'}</span>
                          </button>
                        </div>
                      </div>
                      <div className="wl-orders-toolbar-fields">
                        <label className="wl-orders-search"><span>Buscar pedidos</span><span className="wl-orders-search-field"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/></svg><input type="search" placeholder="Orden, cliente o producto" value={ordersSearch} onChange={(event) => setOrdersSearch(event.target.value)} /></span></label>
                        <label className="wl-orders-filter wl-orders-status">
                          <span>Estado</span>
                          <span className="wl-orders-select">
                            <CircleDot aria-hidden="true" />
                            <select
                              value={selectedStatus}
                              onChange={(event) => { setSelectedStatus(event.target.value as 'ACTIVE' | 'REJECTED' | 'CANCELLED' | 'DELIVERED' | 'COMPLETED'); setOrdersQuickFilter('ALL'); }}
                            >
                              {orderStatusOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            <ChevronDown aria-hidden="true" className="wl-orders-select-chevron" />
                          </span>
                        </label>
                        <label className="wl-orders-filter wl-orders-fulfillment-filter">
                          <span>Tipo de entrega</span>
                          <span className="wl-orders-select">
                            <Truck aria-hidden="true" />
                            <select value={ordersFulfillment} onChange={(event) => setOrdersFulfillment(event.target.value as 'ALL' | 'DELIVERY' | 'PICKUP')}>
                              <option value="ALL">Todos los tipos</option>
                              <option value="DELIVERY">A domicilio</option>
                              <option value="PICKUP">Para recoger</option>
                            </select>
                            <ChevronDown aria-hidden="true" className="wl-orders-select-chevron" />
                          </span>
                        </label>
                      </div>
                    </div>
                    </div>
                    <div className="wl-orders-list-meta" role="status">
                      <span className="wl-orders-list-meta-title">Lista de pedidos</span>
                      <span className="wl-orders-list-meta-detail">
                        {loading || profileLoadState !== 'ready' ? 'Cargando pedidos…' : listSummary}
                      </span>
                    </div>
                    {visibleOrders.length > 0 || selectedOrderForTicket ? (
                      <div className="wl-orders-list space-y-2">
                        {(selectedOrderForTicket && !visibleOrders.some((order: OrderItem) => order.id === selectedOrderForTicket.id) ? [...visibleOrders, selectedOrderForTicket] : visibleOrders).map((order: OrderItem) => {
                          const detailOnly = order === selectedOrderForTicket && !visibleOrders.some((entry: OrderItem) => entry.id === order.id);
                          const scheduledReviewMessage = order.status === 'PENDING' ? scheduledPanelReviewMessage(order.scheduledReview) : null;
                          const isHelper = order.restaurantId !== profile?.id;
                          const hasOwnDelivery = order.restaurant?.hasOwnDelivery ?? profile?.hasOwnDelivery ?? false;
                          const isSupported = order.notes?.includes('[ApoyoId:');
                          const supportNotifyHere = supportNotifyByOrder[order.id];
                          const supportExhaustedHere =
                            (supportNotifyHere?.exhausted ?? false) ||
                            ((order.supportAttempts ?? 0) >= 2 && !order.supportRestaurantId && !order.isSupportRequested);
                          const actionButtons = isHelper
                            // Se conserva el flujo manual del apoyo (iniciar entrega / marcar entregado);
                            // el QR de express es la vía principal que usa el repartidor aliado.
                            ? (order.status === 'READY' ? ['iniciarEntrega'] : order.status === 'IN_TRANSIT' ? ['delivered'] : [])
                            // Pedido de apoyo (restaurante origen): al llegar el repartidor aliado se
                            // habilita confirmar la entrega (PIN si se solicita / efectivo), igual que
                            // con un repartidor SaDeL.
                            : (isSupported
                                ? (order.status === 'READY' && driverArrivedOrders[order.id]
                                    ? ['handover'] as Array<keyof typeof restaurantActionMap>
                                    : [])
                                : getRestaurantActions(order, hasOwnDelivery, Boolean(driverArrivedOrders[order.id])));
                          const authorizedActionButtons = actionButtons;
                          const prepRemaining = getPreparationRemainingMs(order, kitchenClockNow);
                          const scheduledTime = order.scheduledDeliveryAt ? Date.parse(order.scheduledDeliveryAt) : NaN;
                          const preparationActive = ['CONFIRMED', 'PREPARING'].includes(order.status);
                          const deadlineRemaining = order.scheduledDeliveryAt ? scheduledTime - kitchenClockNow : prepRemaining;
                          const hasDeadline = typeof deadlineRemaining === 'number' && Number.isFinite(deadlineRemaining);
                          const isLate = preparationActive && hasDeadline && deadlineRemaining <= 0;
                          const prepMinutes = Math.ceil(Number(deadlineRemaining ?? 0) / 60000);
                          const countdownTone = isLate ? 'is-late' : preparationActive && !order.scheduledDeliveryAt && prepMinutes <= 5 ? 'is-urgent' : '';
                          const productCount = countOrderProducts(order);
                          const paymentLabel = order.paymentMethod === 'CASH' ? 'Efectivo' : order.paymentMethod === 'CREDIT_CARD' ? 'Tarjeta' : order.paymentMethod ? 'Pago anterior' : 'Pago no indicado';
                          const paymentSummary = paymentLabel;
                          const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' });
                          const orderDate = order.createdAt ? new Date(order.createdAt) : null;
                          const isToday = orderDate && Number.isFinite(orderDate.getTime()) && localDay.format(orderDate) === localDay.format(new Date(kitchenClockNow));
                          const summaryDate = isToday && orderDate ? `Hoy · ${new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', hour: 'numeric', minute: '2-digit' }).format(orderDate)}` : order.createdAt ? formatDate(order.createdAt) : 'Fecha no disponible';
                          const summaryAssignment = orderAssignments.state === 'ready' ? orderAssignments.assignments[order.id] : undefined;
                          const hasAssignedDriver = Boolean(order.driver || summaryAssignment || uncertainAssignments[order.id] || (orderAssignments.state === 'loading' && previousAssignments?.[order.id]));
                          const deliveryLabel = order.fulfillmentType !== 'DELIVERY' ? null
                            : order.driver?.user?.name ? `Repartidor: ${order.driver.user.name}`
                            : summaryAssignment ? `Repartidor: ${summaryAssignment.driverName}`
                            : hasOwnDelivery && !isHelper && !order.supportRestaurantId && !order.driver && orderAssignments.state === 'ready' && ['PREPARING', 'READY'].includes(order.status) ? 'Sin repartidor asignado'
                            : null;
                          const prepCountdown = !order.scheduledDeliveryAt && (profile?.businessType === 'RESTAURANT' || (order.preparationTimeMinutes && order.preparationTimeMinutes > 1)) && ['CONFIRMED', 'PREPARING'].includes(order.status) && isPrepCountdownRelevant(order, kitchenClockNow) && (() => {
                            const remainingMs = getPreparationRemainingMs(order, kitchenClockNow);
                            if (remainingMs !== null && remainingMs <= 0) return null;
                            return (
                              <button
                                type="button"
                                onClick={(event) => { event.stopPropagation(); setSelectedOrderForEtaExtension(order); }}
                                className={`wl-comanda-prep-countdown flex flex-none items-center justify-center rounded-lg border px-3 py-1.5 shadow-sm transition active:scale-95 ${
                                  isPreparationTimeUrgent(order, kitchenClockNow)
                                    ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 ring-2 ring-rose-200/50'
                                    : 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
                                }`}
                                title="Modificar tiempo de preparación"
                              >
                                <CountdownText order={order} className="font-black tabular-nums text-xs" />
                              </button>
                            );
                          })();
                          const totalBlock = <>
                            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-600 dark:text-emerald-400">Total del pedido</p>
                            <p className="mt-0.5 text-2xl font-black tracking-tight text-neutral-950 dark:text-white">{formatCurrency(order.totalAmount)}</p>
                          </>;
                          return (
                            <article
                              key={order.id}
                              data-order-status={detailOnly ? undefined : order.status}
                              className={detailOnly ? 'contents' : `wl-order-card rounded-xl border border-neutral-200 bg-white px-5 py-4 shadow-sm border-l-4 ${order.status === 'PENDING' ? 'border-l-amber-500' :
                                order.status === 'CONFIRMED' ? 'border-l-sky-500' :
                                  order.status === 'PREPARING' ? 'border-l-sky-500' :
                                    order.status === 'READY' ? 'border-l-emerald-500' :
                                      order.status === 'COMPLETED' ? 'border-l-teal-500' :
                                        order.status === 'DELIVERED' ? 'border-l-neutral-400' :
                                          order.status === 'REJECTED' || order.status === 'CANCELLED' ? 'border-l-rose-500' :
                                            'border-l-neutral-300'
                                }`}
                            >
                              <div className="wl-order-disclosure">
                                {!detailOnly && <button type="button" className="wl-order-summary" aria-haspopup="dialog" onClick={() => { setActiveTicketTab('comanda'); setSelectedOrderForTicket(order); }}>
                                  <span className="wl-order-summary-primary"><span className="wl-order-summary-top"><strong className="wl-order-number">{order.dailyCounter ? `#${String(order.dailyCounter).padStart(2, '0')}` : 'Número no disponible'}</strong><StatusBadge status={order.status} /></span><span className="wl-order-summary-date"><Clock aria-hidden="true" />{summaryDate}</span></span>
                                  <span className="wl-order-summary-person"><strong><User aria-hidden="true" />{getCustomerFullName(order.customer?.user) || 'Cliente'}</strong><span><span className={`wl-order-fulfillment ${order.fulfillmentType === 'PICKUP' ? 'is-pickup' : ''}`}>{order.fulfillmentType === 'PICKUP' ? 'Pick up' : order.fulfillmentType === 'DELIVERY' ? 'Envío' : 'Tipo no disponible'}</span><span>{productCount} {productCount === 1 ? 'producto' : 'productos'}</span></span>{deliveryLabel && <span className="wl-order-summary-driver"><Bike aria-hidden="true" />{deliveryLabel}</span>}</span>
                                  <span className="wl-order-summary-billing"><strong><span className="sr-only">Total: </span>{formatCurrency(order.totalAmount)}</strong><span className="wl-order-payment">{paymentSummary}</span></span>
                                  {scheduledReviewMessage && <span className="wl-order-summary-alert">Programado: revisión manual necesaria</span>}
                                  <span className="wl-order-summary-time">{order.scheduledDeliveryAt ? <span><Clock aria-hidden="true" />{order.fulfillmentType === 'PICKUP' ? 'Recogida programada' : 'Entrega programada'}: {formatDate(order.scheduledDeliveryAt)}</span> : preparationActive && hasDeadline ? <span className={`wl-order-countdown ${countdownTone}`}><Clock aria-hidden="true" />Preparación: <CountdownText order={order} /></span> : null}{isLate && order.scheduledDeliveryAt && <span className="wl-order-summary-alert">Pedido rezagado</span>}{unreadMessagesMap[order.id] > 0 && <span className="wl-order-summary-alert">{unreadMessagesMap[order.id]} mensaje{unreadMessagesMap[order.id] === 1 ? '' : 's'} nuevo{unreadMessagesMap[order.id] === 1 ? '' : 's'}</span>}</span>
                                  <span className="wl-order-expand"><ArrowRight aria-hidden="true" /><span className="sr-only">Abrir detalle del pedido</span></span>
                                </button>}
                                {orderModalId === order.id && <div className="wl-comanda-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedOrderForTicket(null); }}>
                                <section className="wl-comanda-modal" role="dialog" aria-modal="true" aria-labelledby={`wl-comanda-${order.id}`}>
                                  <div className="wl-comanda-heading">
                                    <div className="wl-comanda-heading-info"><span className="wl-comanda-heading-icon"><ClipboardList aria-hidden="true" /></span><div><span className="wl-comanda-eyebrow">Detalle del pedido</span><div className="wl-comanda-title"><h2 id={`wl-comanda-${order.id}`}>{order.dailyCounter ? `#${String(order.dailyCounter).padStart(2, '0')}` : 'Número no disponible'}</h2><StatusBadge status={order.status} /></div><p>{order.createdAt ? formatDate(order.createdAt) : 'Fecha no disponible'} · {order.fulfillmentType === 'PICKUP' ? 'Para recoger' : 'A domicilio'}</p></div></div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {profile?.enableTicketPrinting && (
                                        <button type="button" title={isPrintingTicket ? 'Imprimiendo comanda' : 'Reimprimir comanda'} aria-label={isPrintingTicket ? 'Imprimiendo comanda' : 'Reimprimir comanda'} onClick={() => void onPrintTicket(order)} disabled={isPrintingTicket} className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-neutral-200 bg-white text-neutral-700 shadow-[0_3px_12px_rgba(23,23,23,0.07)] transition-all hover:border-red-200 hover:bg-red-50 hover:text-red-700 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700">
                                          <Printer aria-hidden="true" className="h-5 w-5" />
                                        </button>
                                      )}
                                      <button type="button" title="Chat" aria-label={activeTicketTab === 'chat' ? 'Volver al detalle' : 'Abrir chat'} aria-pressed={activeTicketTab === 'chat'} onClick={() => setActiveTicketTab(activeTicketTab === 'chat' ? 'comanda' : 'chat')} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-neutral-200 bg-white text-neutral-700 shadow-[0_3px_12px_rgba(23,23,23,0.07)] transition-all hover:border-red-200 hover:bg-red-50 hover:text-red-700 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 aria-pressed:border-red-200 aria-pressed:bg-red-50 aria-pressed:text-red-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700 dark:aria-pressed:border-red-800 dark:aria-pressed:bg-red-950 dark:aria-pressed:text-red-300">
                                        <MessageCircle aria-hidden="true" className="h-5 w-5" />
                                        {unreadMessagesMap[order.id] > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-700 px-1.5 text-xs font-bold text-white">{unreadMessagesMap[order.id] > 9 ? '9+' : unreadMessagesMap[order.id]}</span>}
                                      </button><button type="button" onClick={() => setSelectedOrderForTicket(null)} aria-label="Cerrar detalle del pedido" className="grid h-11 w-11 place-items-center rounded-xl bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-zinc-800 dark:text-white"><X aria-hidden="true" className="h-5 w-5" /></button></div>
                                  </div>
                                  <div className="wl-comanda-content">
                                    {activeTicketTab === 'chat' ? renderTicketChat(order) : <>
                                    {scheduledReviewMessage && <p role="status" className="m-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">{scheduledReviewMessage}</p>}
                                    <TicketReading order={order} prepCountdown={prepCountdown} />
                                    {hasOwnDelivery && order.fulfillmentType !== 'PICKUP' && !order.driver && !order.supportRestaurant?.name && ['PREPARING', 'READY', 'IN_TRANSIT'].includes(order.status) && token && (
                                      <TicketDeliveryAssignment result={assignment.result} retry={assignment.retry}
                                        onReassign={capability.enabled && order.restaurantId === profile?.id && orderAssignments.state === 'ready' && assignment.result.state === 'ready' && assignment.result.assignment?.claimVersion === orderAssignments.assignments[order.id]?.claimVersion && periodOrders.some((current: OrderItem) => current.id === order.id && canReassignDriver(current, orderAssignments, uncertainAssignments[current.id])) ? () => {
                                          const current = periodOrders.find((item: OrderItem) => item.id === order.id) || order;
                                          if (current?.restaurantId === profile?.id && orderAssignments.state === 'ready' && canReassignDriver(current, orderAssignments, uncertainAssignments[current.id])) setReassign({ orderId: current.id, observed: orderAssignments.assignments[current.id] });
                                        } : undefined}
                                        onRelease={releaseCapability.enabled && order.restaurantId === profile?.id && orderAssignments.state === 'ready' && assignment.result.state === 'ready' && assignment.result.assignment?.claimVersion === orderAssignments.assignments[order.id]?.claimVersion && periodOrders.some((current: OrderItem) => current.id === order.id && canReassignDriver(current, orderAssignments, uncertainAssignments[current.id])) ? () => {
                                          const current = periodOrders.find((item: OrderItem) => item.id === order.id) || order;
                                          if (current?.restaurantId === profile?.id && orderAssignments.state === 'ready' && canReassignDriver(current, orderAssignments, uncertainAssignments[current.id])) setRelease({ orderId: current.id, observed: orderAssignments.assignments[current.id] });
                                        } : undefined} />
                                    )}
                                    {uncertainAssignments[order.id] && <p role="alert">Asignación no confirmada; consulta al equipo de reparto antes de volver a intentar.</p>}
                                    {capability.unavailable && <p role="status">El cambio de repartidor no está disponible en este servidor.</p>}
                                    {capability.recovering && !reassign && <p role="alert">Actualiza los pedidos y la disponibilidad antes de cambiar de repartidor. <button type="button" onClick={() => void capability.refreshAfterConflict()}>Actualizar</button></p>}
                                    {releaseCapability.recovering && !release && <p role="alert">Actualiza pedidos y disponibilidad antes de liberar. <button type="button" onClick={() => void releaseCapability.refreshAfterConflict()}>Actualizar</button></p>}
                                <div className="wl-order-details">
                              {/* Fila 1: Cabecera */}
                              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-3">
                                <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
                                  {order.id.startsWith('mock-order-') && (
                                    <span className="rounded bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800 animate-pulse">
                                      SIMULACIÓN
                                    </span>
                                  )}
                                  {(order as any).cancelledBy === 'RESTAURANT' && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 border border-rose-300 px-2.5 py-0.5 text-xs font-bold text-rose-700 shadow-sm">
                                      Cancelado por ti
                                    </span>
                                  )}
                                  {unreadMessagesMap[order.id] > 0 && (
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); setSelectedOrderForTicket(order); setActiveTicketTab('chat'); }}
                                      className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-xs font-black text-white animate-pulse shadow-sm shadow-rose-200 transition hover:bg-rose-600 active:scale-95"
                                    >
                                      💬 {unreadMessagesMap[order.id]} mensaje{unreadMessagesMap[order.id] > 1 ? 's' : ''} nuevo{unreadMessagesMap[order.id] > 1 ? 's' : ''}
                                    </button>
                                  )}
                                </div>
                                  <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2 sm:justify-end">
                                    {(() => {
                                      if (profile?.businessType === 'RESTAURANT') return null;
                                      if (!order.scheduledDeliveryAt) return null;
                                      const isCustomerPending = !order.scheduledDeliveryCustomerAcceptedAt && order.status === 'CONFIRMED';
                                      const isCustomerAccepted = !!order.scheduledDeliveryCustomerAcceptedAt;
                                      return (
                                        <>
                                          {isCustomerPending && (
                                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-[10px] font-bold text-amber-700 shadow-sm shrink-0">
                                              <span className="relative flex h-1.5 w-1.5">
                                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75"></span>
                                                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-600"></span>
                                              </span>
                                              Pendiente de confirmación
                                            </span>
                                          )}
                                          {isCustomerAccepted && (
                                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[10px] font-bold text-emerald-700 shadow-sm shrink-0">
                                              ✅ Cliente confirmó fecha
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={(event) => {
                                              event.stopPropagation();
                                              setSelectedOrderForEtaExtension(order);
                                            }}
                                            className="text-xs text-neutral-500 font-medium flex items-center gap-1 bg-neutral-100/60 px-2 py-1 rounded-lg border border-black/5 shrink-0 hover:bg-neutral-200 transition active:scale-95"
                                          >
                                            📅 {formatDate(order.estimatedDeliveryTime || order.scheduledDeliveryAt || order.createdAt)}
                                          </button>
                                        </>
                                      );
                                    })()}
                                  </div>
                                </div>

                                {/* Fila 2: Cuerpo */}
                                <div className="grid gap-2 text-sm text-neutral-600 mb-4">
                                  {(order as any).fulfillmentType !== 'PICKUP' && (order.driver || order.supportRestaurant?.name || ['READY', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERED'].includes(order.status)) && (
                                  <div className="flex items-center gap-2">
                                    <svg className="w-4 h-4 text-neutral-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                    </svg>
                                    {order.driver?.user?.name && order.isAcceptedByDriver ? (
                                      <div className="relative">
                                        <button
                                          type="button"
                                          onClick={() => setDriverContactOpen((prev: any) => ({ ...prev, [order.id]: !prev[order.id] }))}
                                          className="flex items-center gap-1.5 bg-neutral-100 dark:bg-zinc-800 rounded-full pr-3 pl-1 py-1 transition active:scale-[0.97]"
                                        >
                                          {order.driver.user.profilePhoto ? (
                                            <img src={order.driver.user.profilePhoto} alt={order.driver.user.name} className="w-5 h-5 rounded-full object-cover shadow-sm" />
                                          ) : (
                                            <div className="w-5 h-5 rounded-full bg-sky-100 dark:bg-sky-900 flex items-center justify-center text-[9px] font-bold text-sky-600 dark:text-sky-300">
                                              {order.driver.user.name.charAt(0).toUpperCase()}
                                            </div>
                                          )}
                                          <span className="font-semibold text-neutral-800 dark:text-zinc-200 text-xs">
                                            🛵 {order.driver.user.name}
                                          </span>
                                  {(order as any).fulfillmentType !== 'PICKUP' && driverArrivedOrders[order.id] && ['CONFIRMED', 'PREPARING', 'READY'].includes(order.status) && (
                                            <span className="text-[10px] font-bold text-emerald-600 bg-emerald-100 dark:bg-emerald-900/30 dark:text-emerald-400 ml-1 px-1.5 py-0.5 rounded-full">● En el restaurante</span>
                                          )}
                                        </button>
                                        {driverContactOpen[order.id] && order.driver.user.phone && (
                                          <div className="absolute top-full left-0 mt-1.5 z-50 flex gap-1.5">
                                            <a
                                              href={`tel:${order.driver.user.phone}`}
                                              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-bold shadow-lg transition active:scale-[0.95]"
                                            >
                                              <span>📞</span> Llamar
                                            </a>
                                          </div>
                                        )}
                                      </div>
                                    ) : order.driver?.user?.name && !order.isAcceptedByDriver ? (
                                      <span className="font-medium text-sky-600 bg-sky-50 px-2 py-0.5 rounded border border-sky-100/50">
                                        Asignado (Esperando confirmación)
                                      </span>
                                    ) : order.supportRestaurant?.name || (isSupported && supportAliadoNamesByOrder[order.id]) ? (
                                      <span className="inline-flex items-center gap-1.5 bg-emerald-50 border border-emerald-100 rounded-full pr-3 pl-1 py-1">
                                        <div className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center text-[9px] font-bold text-emerald-700">
                                          🤝
                                        </div>
                                        <span className="font-semibold text-emerald-800 dark:text-emerald-300 text-xs">
                                          {isHelper
                                            ? `🧑‍🍳 ${order.restaurant?.name || 'Red aliada'}`
                                            : `🛵 ${order.supportRestaurant?.name || supportAliadoNamesByOrder[order.id] || 'Restaurante aliado'}`}
                                        </span>
                                        <span className="text-[9px] font-bold text-emerald-600 bg-emerald-100 px-1.5 py-0.5 rounded-full">
                                          {isHelper ? 'Entrega de apoyo' : 'Apoyo a red'}
                                        </span>
                                        {!isHelper && driverArrivedOrders[order.id] && order.status === 'READY' && (
                                          <span className="text-[9px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-full">
                                            🛵 Repartidor en tienda
                                          </span>
                                        )}
                                      </span>
                                    ) : hasOwnDelivery ? (
                                      <span className="font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100/50">
                                        {order.status === 'DELIVERED' ? 'Entregado' : order.status === 'IN_TRANSIT' ? 'En camino' : order.status === 'PICKED_UP' ? 'Recogido para entrega' : 'Pendiente de recolección'}
                                      </span>
                                    ) : (
                                      <span className="font-medium text-sky-600 bg-sky-50 px-2 py-0.5 rounded border border-sky-100/50">
                                        Sin repartidor asignado
                                      </span>
                                    )}
                                    {order.driver && !order.driverArrivedAt && !driverArrivedOrders[order.id] && !['PICKED_UP', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'].includes(order.status) && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setUnassignConfirmOrderId(order.id);
                                        }}
                                        disabled={activeActionKey === `${order.id}:quitarRepartidor`}
                                        className="ml-2 text-xs font-semibold text-red-600 hover:text-red-500 disabled:text-neutral-400"
                                      >
                                        {activeActionKey === `${order.id}:quitarRepartidor` ? 'Quitando...' : '✖ Quitar'}
                                      </button>
                                    )}
                                    {order.batchId && order.deliverySequence && (
                                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-violet-50 dark:bg-violet-950/20 border border-violet-200 dark:border-violet-900/30 px-2 py-0.5 text-[9px] font-bold text-violet-700 dark:text-violet-400">
                                        📦 Lote #{(order.deliverySequence ?? 0) + 1}
                                      </span>
                                    )}
                                  </div>
                                )}

                                {(() => {
                                  const ms = getPreparationRemainingMs(order, kitchenClockNow);
                                  let isDelayed = false;
                                  let overdueMinutes = 0;
                                  if (order.scheduledDeliveryAt) {
                                    const scheduledMs = new Date(order.scheduledDeliveryAt).getTime() - kitchenClockNow;
                                    if (scheduledMs <= 0) {
                                      isDelayed = true;
                                      overdueMinutes = Math.max(1, Math.round(Math.abs(scheduledMs) / 60000));
                                    }
                                  } else {
                                    const safeMs = ms ?? 0;
                                    isDelayed = safeMs <= 0;
                                    overdueMinutes = isDelayed ? Math.max(1, Math.round(Math.abs(safeMs) / 60000)) : 0;
                                  }
                                  const validStatus = order.status === 'CONFIRMED' || order.status === 'PREPARING';
                                  if (validStatus && isDelayed) {
                                    return (
                                      <button
                                        type="button"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          setSelectedOrderForEtaExtension(order);
                                        }}
                                        className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-left text-rose-900 shadow-sm transition hover:border-rose-300 hover:bg-rose-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 active:scale-[0.99] dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-100 dark:hover:bg-rose-950/50"
                                      >
                                        <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                         <div className="flex min-w-0 flex-1 flex-col">
                                           <span className="text-xs font-extrabold">Retraso de entrega</span>
                                           <span className="mt-0.5 text-[11px] font-medium opacity-80">Atrasado {overdueMinutes} min · Ajustar horario</span>
                                         </div>
                                         <span className="shrink-0 rounded-lg bg-rose-600 px-3 py-2 text-[11px] font-bold text-white shadow-sm dark:bg-rose-500">Revisar</span>
</button>
                                     );
                                   }
                                   if (validStatus && order.scheduledDeliveryAt && !isDelayed) {
                                     const scheduledTime = new Date(order.scheduledDeliveryAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
                                     return (
                                        <button
                                          type="button"
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            setSelectedOrderForEtaExtension(order);
                                          }}
                                          aria-label={`Modificar la entrega programada para ${scheduledTime}`}
                                          title="Toca para agregar tiempo o reprogramar"
                                          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-sky-100 bg-sky-50/70 px-3 py-2.5 text-xs font-semibold text-sky-800 transition hover:border-sky-200 hover:bg-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 active:scale-[0.99] dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200 dark:hover:bg-sky-950/50"
                                        >
                                          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>
                                          <span>{order.fulfillmentType === 'PICKUP' ? 'Recogida programada' : 'Entrega programada'} · {scheduledTime} · Ajustar</span>
                                        </button>
                                     );
                                   }
                                   return null;
                                 })()}

                                {(order as any).fulfillmentType !== 'PICKUP' && (order.status === 'CONFIRMED' || order.status === 'PREPARING') && !order.driver && !order.noDriversAvailable && !hasOwnDelivery && (
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-sky-100 bg-sky-50/70 px-3 py-2 text-xs font-semibold text-sky-800 shadow-sm animate-pulse w-fit">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-sky-500"></span>
                    </span>
                                    Asignando repartidor...
                                  </div>
                                )}

                                {(order as any).fulfillmentType !== 'PICKUP' && (order.status === 'CONFIRMED' || order.status === 'PREPARING') && !order.driver && order.noDriversAvailable && !hasOwnDelivery && (
                                  <div className="mt-2 flex flex-col gap-1 rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-2.5 text-xs font-semibold text-rose-800 shadow-sm">
                                    <div className="flex items-center gap-2">
                                      <span className="relative flex h-2.5 w-2.5">
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-600"></span>
                                      </span>
                                      <span>No hay repartidores disponibles en tu zona</span>
                                    </div>
                                    <span className="text-[10px] font-normal text-rose-600 leading-normal">
                                      Puedes asumir la entrega tú mismo o solicitar apoyo a la red de restaurantes cercanos.
                                    </span>
                                  </div>
                                )}
                                {/* Pago en efectivo ya confirmado */}
                                {order.status === 'PICKED_UP' && order.paymentMethod === 'CASH' && (order as any).cashPaymentConfirmedAt && (
                                  <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                                    <span>✅</span> Pago en efectivo confirmado — repartidor habilitado para salir
                                  </div>
                                )}

                                {order.status === 'PENDING' && order.paymentMethod === 'CREDIT_CARD' && (
                                    <div className="mt-3 rounded-2xl border border-emerald-100 bg-emerald-50 p-4" onClick={(e) => e.stopPropagation()}>
                                      <div className="flex items-center gap-2">
                                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                                        <span className="rounded-md border border-emerald-100 bg-white px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
                                          Pago con tarjeta
                                        </span>
                                      </div>
                                      <p className="mt-2 rounded-xl border border-emerald-100 bg-white/70 p-3 text-xs font-medium text-emerald-700">
                                        {order.paymentStatus === 'COMPLETED' ? 'Pago confirmado por la pasarela.' : 'Consulta el estado del pago antes de continuar.'}
                                      </p>
                                    </div>
                                )}
                              </div>

                              {/* Boton de Emergencia: Asumir Reparto o Pedir Apoyo (solo delivery) */}
                              {((order as any).fulfillmentType !== 'PICKUP' && !order.supportRestaurantId && (order.status === 'READY' || ((order.status === 'CONFIRMED' || order.status === 'PREPARING') && order.noDriversAvailable)) && !order.driver) ? (
                                <div className="flex flex-col gap-2 mt-2" onClick={(e) => e.stopPropagation()}>
                                  {/* Esperando respuesta de la red: solo informativo, nunca bloquea acciones */}
                                  {order.isSupportRequested && order.supportRequestedAt && (
                                    <div className="rounded-[16px] border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
                                      <div className="flex items-center gap-2">
                                        <span className="relative flex h-2.5 w-2.5 shrink-0">
                                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75"></span>
                                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-sky-500"></span>
                                        </span>
                                        <div className="min-w-0 flex-1">
                                          <p className="font-semibold">Esperando respuesta de la red…</p>
                                          <p className="text-xs text-sky-600 mt-0.5">
                                            {(() => {
                                              const elapsedMs = Math.max(0, supportCountdownNow - new Date(order.supportRequestedAt!).getTime());
                                              const remainingMs = Math.max(0, 2 * 60 * 1000 - elapsedMs);
                                              const secs = Math.ceil(remainingMs / 1000);
                                              const mm = Math.floor(secs / 60);
                                              const ss = secs % 60;
                                              return remainingMs <= 0
                                                ? 'Finalizando solicitud…'
                                                : `Si nadie responde en ${mm}:${String(ss).padStart(2, '0')} min, el pedido queda para ti.`;
                                            })()}
                                          </p>
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  {supportNotifyHere ? (
                                    <div className="rounded-[16px] border border-rose-100 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                                      <div className="flex items-center gap-2">
                                        <span className="text-base">😕</span>
                                        <div className="min-w-0 flex-1">
                                          <p className="font-semibold">Nadie aceptó tu solicitud de apoyo</p>
                                          {supportNotifyHere.exhausted ? (
                                            <p className="text-xs text-rose-600 mt-0.5">Agotaste los 2 intentos. Solo puedes ir a entregar tú mismo.</p>
                                          ) : (
                                            <p className="text-xs text-rose-600 mt-0.5">
                                              Puedes reintentar (te queda{supportNotifyHere.attemptsLeft === 1 ? '' : 'n'} {supportNotifyHere.attemptsLeft} intento{supportNotifyHere.attemptsLeft === 1 ? '' : 's'}) o entregarlo tú mismo.
                                            </p>
                                          )}
                                        </div>
                                        {!WINGSLAB_BUSINESS.ownDeliveryOnly && !supportNotifyHere.exhausted && !order.isSupportRequested && (
                                          <button
                                            type="button"
                                            onClick={() => void runOrderAction(order.id, 'solicitarApoyo')}
                                            disabled={activeActionKey === `${order.id}:solicitarApoyo`}
                                            className="shrink-0 rounded-full bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                                          >
                                            {activeActionKey === `${order.id}:solicitarApoyo` ? 'Reenviando...' : 'Reintentar'}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ) : null}
                                  <div className="flex flex-col sm:flex-row gap-2">
                                      {!WINGSLAB_BUSINESS.ownDeliveryOnly && !profile?.hasOwnDelivery && !supportExhaustedHere && !supportNotifyHere?.exhausted && !order.isSupportRequested && (
                                      <button
                                        type="button"
                                        onClick={() => void runOrderAction(order.id, 'solicitarApoyo')}
                                        disabled={activeActionKey === `${order.id}:solicitarApoyo`}
                                        className="flex-1 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-semibold text-sky-700 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-400"
                                      >
                                        {activeActionKey === `${order.id}:solicitarApoyo`
                                          ? 'Enviando...'
                                          : '🤝 Pedir apoyo a red'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ) : null}
                                </div>
                                    </>}
                                  </div>
                                  {activeTicketTab !== 'chat' && (
                              <div className="wl-comanda-actions flex flex-col gap-4 border-t border-neutral-200/70 pt-4 dark:border-white/10 sm:flex-row sm:items-end sm:justify-between" onClick={(e) => e.stopPropagation()}>
                                <div>
                                  {(() => {
                                    if (isHelper) {
                                      return (
                                        <>
                                          {totalBlock}
                                          <p className="text-[10px] text-emerald-600 font-medium flex items-center gap-1 mt-1">
                                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                            {order.paymentMethod === 'CASH'
                                              ? `Entregas ${formatCurrency(order.totalAmount - (order.deliveryFee || 0))} al restaurante y cobras ${formatCurrency(order.totalAmount)} al cliente`
                                              : 'Recibe la tarifa por la entrega del apoyo'}
                                          </p>
                                        </>
                                      );
                                    }

                                    if (hasOwnDelivery && (order as any).fulfillmentType !== 'PICKUP') {
                                      return (
                                        <>
                                          {totalBlock}
                                        </>
                                      );
                                    }

                                    // Restaurant delivering themselves
                                    if (order.deliveredByRestaurant) {
                                      return (
                                        <>
                                          {totalBlock}
                                          {order.status !== 'DELIVERED' && (
                                            <p className="text-[10px] text-neutral-500">Tú realizas la entrega. El cliente paga el total.</p>
                                          )}
                                        </>
                                      );
                                    }

                                    // Platform delivery
                                    if ((order as any).fulfillmentType === 'PICKUP') {
                                      return (
                                        <>
                                          {totalBlock}
                                          <p className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-1">
                                            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                            El cliente recoge en sucursal
                                          </p>
                                        </>
                                      );
                                    }

                                    if (order.paymentMethod === 'CASH') {
                                      const supportDelivery = !!order.supportRestaurantId;
                                      return (
                                        <>
                                          {totalBlock}
                                          {!['PICKED_UP', 'IN_TRANSIT', 'DELIVERED'].includes(order.status) && !order.cashPaymentConfirmedAt && (
                                            supportDelivery
                                              ? <p className="text-[10px] text-neutral-500">Entregar al aliado al recoger; él cobra el total al cliente y le queda el envío.</p>
                                              : <p className="text-[10px] text-neutral-500">El repartidor cobra el total al cliente.</p>
                                          )}
                                        </>
                                      );
                                    }

                                    if (order.paymentMethod) {
                                      const handedOver = ['PICKED_UP', 'IN_TRANSIT', 'DELIVERED'].includes(order.status);
                                      return (
                                        <>
                                          {totalBlock}
                                          {order.supportRestaurantId ? (
                                            handedOver ? (
                                              <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2">
                                                <div className="flex items-center justify-between">
                                                  <span className="text-[11px] font-semibold text-emerald-600">✅ Ya pagado al repartidor de apoyo</span>
                                                  <span className="text-sm font-bold text-emerald-700">{formatCurrency(order.deliveryFee)}</span>
                                                </div>
                                                <p className="text-[9px] text-emerald-500 mt-0.5 leading-tight">
                                                  El total del pedido cuenta como ingreso del restaurante aliado; él gana solo el envío.
                                                </p>
                                              </div>
                                            ) : (
                                              (order as any).fulfillmentType !== 'PICKUP' && (
                                                <div className="mt-2 rounded-xl border border-dashed border-rose-200 bg-rose-50/60 px-3 py-2">
                                                  <div className="flex items-center justify-between">
                                                    <span className="text-[11px] font-semibold text-rose-600">👉 Pagar al restaurante aliado</span>
                                                    <span className="text-sm font-bold text-rose-700">{formatCurrency(order.deliveryFee)}</span>
                                                  </div>
                                                  <p className="text-[9px] text-rose-400 mt-0.5 leading-tight">
                                                    Entregar en efectivo al restaurante aliado al recoger el pedido
                                                  </p>
                                                </div>
                                              )
                                            )
                                          ) : (
                                            !handedOver && !order.deliveredByRestaurant && (order as any).fulfillmentType !== 'PICKUP' && (
                                              <div className="mt-2 rounded-xl border border-dashed border-rose-200 bg-rose-50/60 px-3 py-2">
                                                <div className="flex items-center justify-between">
                                                  <span className="text-[11px] font-semibold text-rose-600">👉 Pagar al repartidor</span>
                                                  <span className="text-sm font-bold text-rose-700">{formatCurrency(order.deliveryFee)}</span>
                                                </div>
                                                <p className="text-[9px] text-rose-400 mt-0.5 leading-tight">
                                                  Entregar en efectivo al repartidor al recoger el pedido
                                                </p>
                                              </div>
                                            )
                                          )}
                                        </>
                                      );
                                    }

                                    // Fallback if paymentMethod is missing
                                    return (
                                      <>
                                        {totalBlock}
                                      </>
                                    );
                                  })()}

                                  {Number(order.promoDiscountAmount || 0) > 0 && (
                                    <div className="mt-3 inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-sky-100 bg-sky-50/60 px-3 py-2">
                                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500 text-white">
                                        <Tag className="h-3 w-3" strokeWidth={2.5} />
                                      </span>
                                      <span className="text-[11px] font-semibold text-neutral-500">Descuento aplicado</span>
                                      <span className="text-[12px] font-bold text-sky-700">-{formatCurrency(Number(order.promoDiscountAmount))}</span>
                                    </div>
                                  )}
                                </div>
                                <div className="wl-order-detail-actions">
                                  {!isHelper && ['CONFIRMED', 'PREPARING'].includes(order.status) && !(order as any).cancelledBy && (
                                    <button type="button" onClick={() => onCancelOrder(order)} className="wl-order-action-cancel min-h-11 rounded-full border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700 transition hover:bg-rose-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                                      Cancelar pedido
                                    </button>
                                  )}
                                  {!isHelper && hasOwnDelivery && order.restaurantId === profile?.id && (canAssignDriver(order, orderAssignments, uncertainAssignments[order.id]) || (orderAssignments.state === 'loading' && previousAssignments && canAssignDriver(order, { state: 'ready', assignments: previousAssignments }, uncertainAssignments[order.id]))) && (
                                    <button type="button" onClick={() => setChoiceOrderId(order.id)} disabled={orderAssignments.state !== 'ready'} className="wl-order-action-assign inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-red-700 px-5 py-2.5 text-sm font-bold text-white shadow-[0_8px_20px_-10px_rgba(185,28,28,0.85)] transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-not-allowed disabled:opacity-50">
                                      <Bike aria-hidden="true" className="h-[18px] w-[18px]" />
                                      Asignar reparto
                                    </button>
                                  )}
                                  {!hasOwnDelivery && ((order as any).fulfillmentType !== 'PICKUP' && !order.supportRestaurantId && order.status === 'READY' && !order.driver && !order.deliveredByRestaurant) && (
                                    <button
                                      type="button"
                                      onClick={() => void runOrderAction(order.id, 'asumirReparto')}
                                      disabled={activeActionKey === `${order.id}:asumirReparto`}
                                      className="min-h-11 rounded-xl border border-emerald-200 bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-[0_4px_12px_rgba(16,185,129,0.2)] transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-neutral-300 disabled:text-neutral-500"
                                    >
                                      {activeActionKey === `${order.id}:asumirReparto` ? 'Procesando...' : 'Generar QR de reparto'}
                                    </button>
                                  )}
                                  {['READY', 'IN_TRANSIT'].includes(order.status) && order.deliveredByRestaurant && !isHelper && !order.supportRestaurantId && !hasAssignedDriver && (hasOwnDelivery || !order.driver) && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const isSessionCurrent = captureSessionGuard();
                                        if (!isSessionCurrent()) return;
                                        try {
                                          let response = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, `/restaurant-panel/pedidos/${order.id}/delivery-token`, {
                                            cache: 'no-store',
                                            headers: {
                                              Authorization: `Bearer ${token}`,
                                            },
                                          });
                                          if (!isSessionCurrent()) return;
                                          if (response.status === 410) {
                                            if (!window.confirm('El QR venció. ¿Renovar el enlace de reparto? El enlace anterior no funcionará y deberás compartir el nuevo con el repartidor.')) return;
                                            if (!isSessionCurrent()) return;
                                            const renewal = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, `/restaurant-panel/pedidos/${order.id}/delivery-token/renew`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
                                            if (!isSessionCurrent()) return;
                                            if (!renewal.ok) {
                                              pushToast('error', 'No se pudo renovar', 'Comprueba el estado del pedido y vuelve a intentarlo.');
                                              return;
                                            }
                                             response = renewal;
                                          }
                                          const res = await response.json();
                                          if (!isSessionCurrent()) return;
                                          if (res.success && res.data) {
                                            setActiveQrCodeData({
                                              token: res.data.token,
                                              orderReference: res.data.orderReference,
                                              id: order.id,
                                              url: res.data.url,
                                            });
                                          } else {
                                            pushToast('error', 'Error', 'No se encontró un reparto activo para este pedido.');
                                          }
                                        } catch (err) {
                                          if (isSessionCurrent()) pushToast('error', 'Error de red', 'No se pudo conectar con el servidor.');
                                        }
                                      }}
                                      className="wl-order-action-qr w-full sm:w-auto justify-center rounded-full px-5 py-2.5 sm:py-2 text-sm font-semibold transition flex items-center gap-2"
                                    >
                                      <span>🛵 Ver QR de reparto</span>
                                    </button>
                                  )}

                                  {isHelper && !hasAssignedDriver && !['DELIVERED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'PENDING'].includes(order.status) && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const isSessionCurrent = captureSessionGuard();
                                        if (!isSessionCurrent()) return;
                                        try {
                                          const response = await restaurantAuthenticatedRequest(authenticatedTransport, apiBase, token, `/restaurant-panel/pedidos/${order.id}/delivery-token`, {
                                            headers: {
                                              Authorization: `Bearer ${token}`,
                                            },
                                          });
                                          if (!isSessionCurrent()) return;
                                          const res = await response.json();
                                          if (!isSessionCurrent()) return;
                                          if (res.success && res.data) {
                                            setActiveQrCodeData({
                                              token: res.data.token,
                                              orderReference: res.data.orderReference,
                                              id: order.id,
                                              url: res.data.url,
                                            });
                                          } else {
                                            pushToast('error', 'Error', 'No se encontró un reparto activo para este pedido.');
                                          }
                                        } catch (err) {
                                          if (isSessionCurrent()) pushToast('error', 'Error de red', 'No se pudo conectar con el servidor.');
                                        }
                                      }}
                                      className="wl-order-action-qr w-full sm:w-auto justify-center rounded-full px-5 py-2.5 sm:py-2 text-sm font-semibold transition flex items-center gap-2"
                                    >
                                      <span>🛵 Ver QR de reparto</span>
                                    </button>
                                  )}

                                  {/* Botones de Accion (solo para pedidos propios; las entregas de apoyo usan el QR) */}
                                  {!isHelper && authorizedActionButtons.length > 0 ? (
                                    <div className="wl-order-detail-action-group">
                                      {[...authorizedActionButtons].sort((a, b) =>
                                        a === 'accept' && b === 'reject' ? 1 : a === 'reject' && b === 'accept' ? -1 : 0
                                      ).map((actionKey) => {
                                        const action = restaurantActionMap[actionKey];
                                        const isBusy = activeActionKey === `${order.id}:${actionKey}`;
                                        const tone =
                                          actionKey === 'accept'
                                            ? 'primary'
                                            : actionKey === 'reject' || actionKey === 'cancel'
                                              ? 'danger'
                                              : actionKey === 'preparing'
                                                ? 'warning'
                                                : 'success';

                                        return (
                                          <ActionButton
                                            key={actionKey}
                                            onClick={() => {
                                              if (actionKey === 'accept') {
                                                openAcceptOrderPrompt(order.id);
                                              } else if (actionKey === 'reject') {
                                                setRejectPromptOrderId(order.id);
                                              } else if (actionKey === 'handover') {
                                                setHandoverPromptOrderId(order.id);
                                              } else if (actionKey === 'delivered') {
                                                setEmergencyReason('');
                                                setEmergencyConfirmed(false);
                                                setEmergencyDeliveryOrderId(order.id);
                                              } else if (actionKey === 'cancel') {
                                                onCancelOrder(order);
                                              } else {
                                                void runOrderAction(order.id, actionKey);
                                              }
                                            }}
                                            disabled={isBusy}
                                            tone={tone}
                                          >
                                            {isBusy ? 'Procesando...' : action.label}
                                          </ActionButton>
                                        );
                                      })}
                                    </div>
                                  ) : null}

                                  {!isHelper && (order as any).fulfillmentType === 'PICKUP' && order.status === 'READY' ? (
                                    <div className="wl-order-detail-action-group">
                                      <ActionButton
                                        tone="success"
                                        onClick={() => {
                                          setPickupConfirmOrderId(order.id);
                                          setPickupConfirmPinInput('');
                                          setPickupConfirmError(null);
                                          setPickupConfirmAttemptsLeft(3);
                                        }}
                                      >
                                        <Check className="h-4 w-4" aria-hidden="true" />
                                        Confirmar recolección
                                      </ActionButton>
                                    </div>
                                  ) : null}

                                </div>
                              </div>

                                  )}
                                </section>
                                </div>}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <>
                        <div className="wl-orders-empty" role="status"><span><ClipboardList aria-hidden="true" /></span><h2>{loading ? 'Cargando órdenes' : orderSyncError ? 'No se pudieron actualizar las órdenes' : hasListFilters ? 'Sin resultados para estos filtros' : selectedStatus === 'ACTIVE' ? 'No hay órdenes activas' : 'No hay órdenes en este estado'}</h2><p>{loading ? 'Espera un momento.' : orderSyncError ? 'Revisa la conexión e intenta consultar de nuevo.' : hasListFilters ? 'Prueba con otro filtro o limpia la búsqueda.' : selectedStatus === 'ACTIVE' ? 'Los nuevos pedidos aparecerán aquí.' : 'Prueba con otra fecha o estado.'}</p>{!loading && !orderSyncError && hasListFilters ? <button type="button" className="wl-orders-empty-reset" onClick={clearListFilters}>Limpiar filtros de la lista</button> : null}{!loading && !orderSyncError && selectedStatus === 'ACTIVE' && !hasListFilters && completedCount > 0 ? <button type="button" className="wl-orders-empty-reset" onClick={() => setSelectedStatus('DELIVERED')}>Ver completadas del periodo ({completedCount})</button> : null}</div>
                      </>
                    )}
                    </>}
                    {rejectPromptOrder && (
                      <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="reject-order-title" aria-describedby="reject-order-description">
                        <div className="w-full max-w-sm rounded-[28px] border border-black/5 bg-white p-6 shadow-[0_28px_90px_rgba(15,15,15,0.3)] dark:border-neutral-700 dark:bg-neutral-900">
                          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-[20px] border border-red-100 bg-red-50 text-[#bb0a0e] shadow-[0_8px_24px_rgba(187,10,14,0.10)] dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                            <AlertTriangle className="h-7 w-7" aria-hidden="true" />
                          </div>
                          <p className="text-center text-[10px] font-extrabold uppercase tracking-[0.15em] text-[#bb0a0e] dark:text-red-300">Confirmación de pedido</p>
                          <h2 id="reject-order-title" className="mt-2 text-center text-xl font-extrabold tracking-tight text-neutral-950 dark:text-white">¿Rechazar {rejectPromptOrder.dailyCounter ? `el pedido #${rejectPromptOrder.dailyCounter}` : 'este pedido'}?</h2>
                          <p id="reject-order-description" className="mt-2 text-center text-sm leading-6 text-neutral-600 dark:text-neutral-300">
                            {rejectPromptOrder.paymentMethod === 'CREDIT_CARD' && rejectPromptOrder.paymentStatus === 'COMPLETED'
                              ? 'Se notificará al cliente y se encolará el reembolso del pago con tarjeta.'
                              : 'Se notificará al cliente y el pedido quedará rechazado.'}
                          </p>
                          <div className="mt-5 flex gap-2">
                            <button type="button" autoFocus onClick={() => setRejectPromptOrderId(null)} disabled={Boolean(activeActionKey)} className="min-h-12 flex-1 rounded-2xl border border-neutral-300 bg-white px-3 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700">Volver</button>
                            <button type="button" disabled={Boolean(activeActionKey)} onClick={() => {
                              const orderId = rejectPromptOrder.id;
                              setRejectPromptOrderId(null);
                              void runOrderAction(orderId, 'reject');
                            }} className="min-h-12 flex-1 rounded-2xl bg-[#bb0a0e] px-3 text-sm font-bold text-white transition hover:bg-[#a2080c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50">
                              {activeActionKey === `${rejectPromptOrder.id}:reject` ? 'Rechazando...' : 'Sí, rechazar'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                   </section>
  );
});
