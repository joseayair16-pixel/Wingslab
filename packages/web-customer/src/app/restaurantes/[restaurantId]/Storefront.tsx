'use client';
import { PAYMENT_METHODS, WINGSLAB_BUSINESS, type SupportedPaymentMethod } from '@sadel/shared';
import { getWingslabSocketUrl } from '@sadel/shared';
import { AlertTriangle, ArrowLeft, BadgePercent, Banknote, Bike, Check, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, CirclePlus, ClipboardCheck, Clock, CreditCard, DollarSign, Home, Loader2, Mail, Map, MapPin, MessageCircle, Minus, Plus, RefreshCw, Search, ShoppingBag, Store, Tag, Ticket, Trash2, User, X, ZoomIn, Drumstick, Utensils } from 'lucide-react';
import officialWordmark from '../../../assets/wingslab-wordmark-red.png';
import officialWhiteWordmark from '../../../assets/wingslab-wordmark.png';
import { stableCategoryAtScrollLine, categoryScrollLine } from '../../../lib/categoryScroll';
import { menuProductQuantity } from '../../../lib/menuQuantity';
import { featuredPromotion, getMultiBuyInfo } from '../../../lib/featured-promotion';
import { fetchCardPaymentConfig, isCardPaymentEnabled } from '../../../lib/card-payment';
import { scheduledTimeError } from '../../../lib/scheduled-order';
import { restaurantAvailabilityValidationMessage } from '../../../lib/checkout-validation';
import { clearLegacyCheckoutProfile, readCheckoutProfile, writeCheckoutProfile } from '../../../lib/checkout-profile-storage';
import { customerLocationFromCoordinates, readCustomerLocation, writeCustomerLocation, type CustomerLocation } from '../../../lib/customer-location';
import { sanitizePublicRestaurantProfile } from '../../../lib/public-restaurant-profile';
import { isNativePlatform, nativeGetCurrentPosition } from '../../../lib/native';
import { giftExtrasCents, isGiftSelectionCurrent, loyaltySelectionNeedsReview } from '../../../lib/loyaltyGift';
import { CustomerNavigation } from '../../../components/CustomerNavigation';
import { CartIcon } from '../../../components/CartIcon';

import { memo, use, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { AuthUser, clearStoredSession, readStoredSession, requestJson, submitReview, getOrderStatusLabel, isRestaurant, ApiRequestError, isSessionInvalidError, setGlobalSessionExpiredHandler, forceSessionExpired, logoutStoredSession } from '@sadel/shared';
import { installSocketRecovery } from '../../../../../shared/src/socket-recovery';
import { MenuPromotions } from '../../../components/MenuPromotions';
import { io } from 'socket.io-client';
import { AuthModal } from '../../../components/AuthModal';
import { SessionClosedModal, consumeSessionClosedNotice } from '../../../components/SessionClosedModal';
import { CompactActiveOrderBanner, computeDelayState, formatEstimatedArrivalMinutes, formatOverdueMinutes } from '../../../components/CompactActiveOrderBanner';
import { buildWeekSchedule, formatHour12, formatNextOpen, getCurrentShiftClose } from '../../../lib/operatingHours';
import { completeOrderIntent, resolveOrderIntentKey } from '../../../lib/orderIntentKey';
import { buildOrderAcceptedNotice } from '../../../lib/orderStatusNotices';
import { ensureGoogleMapsScript, isGoogleMapsUnavailable } from '../../../lib/googleMaps';
import RatingModal from '../../../components/RatingModal';
import { OrderLoyaltyCelebration } from '../../../components/OrderLoyaltyCelebration';
import { useForegroundPolling } from '../../../hooks/useForegroundPolling';
import CartDrawer from '../../../components/CartDrawer';
import CartOwnerConflictModal, { type CartOwnerConflict } from '../../../components/CartOwnerConflictModal';
import CartRecoveryModal, { type CartRecoveryPrompt } from '../../../components/CartRecoveryModal';
import { cartOwnerForUser } from '../../../lib/cart-owner';
import { finishCartRecovery, inspectCartRecovery, type RecoverySession } from '../../../lib/cart-recovery';
import { LoyaltyOfferLine, LoyaltyOfferModal } from '../../../components/LoyaltyOffer';
import ImageZoomLightbox from '../../../components/ImageZoomLightbox';
import { setCardCheckoutDraft, type CardCheckoutDraft } from '../../../lib/card-checkout-draft';
import CardPaymentCheckout from '../../../components/CardPaymentCheckout';
import SavedCardSelector from '../../../components/SavedCardSelector';
import type { SavedCard } from '../../../lib/savedCards';
import { createPlacesSource, fetchSelectedPlaceFields } from '../../../lib/places';
import type { PublicRestaurantDetail } from '../../../lib/public-menu-types';
import type { MenuPromotion } from '../../../lib/menu-promotions';

function weightInputGrams(input: string, unit: 'g' | 'kg'): number | null {
  const normalized = input.replace(',', '.');
  if (!(unit === 'g' ? /^\d+$/ : /^\d+(?:\.\d{1,3})?$/).test(normalized)) return null;
  const grams = Math.round(Number(normalized) * (unit === 'kg' ? 1000 : 1));
  return Number.isSafeInteger(grams) ? grams : null;
}

function isValidWeightInput(input: string, unit: 'g' | 'kg', min: number, max: number): boolean {
  const grams = weightInputGrams(input, unit);
  return grams !== null && grams >= min && grams <= max;
}

type OrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'READY'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REJECTED';

import { revokeCustomerPush } from '../../../lib/revokeCustomerPush';
import { useCustomerSounds } from '../../../hooks/useCustomerSounds';
import { ScheduleProposalModal } from '../../../components/ScheduleProposalModal';
import { useCartStore, type CartItem } from '../../../store/cartStore';

type CheckoutForm = {
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
  reference: string;
  latitude: string;
  longitude: string;
  paymentMethod: SupportedPaymentMethod | null;
  notes: string;
  storeNotes: string;
  promoCode: string;
};

type DeliveryPreset = {
  city: string;
  state: string;
  zipCode: string;
  country: string;
  latitude: string;
  longitude: string;
  label: string;
};

type CustomerOrderListItem = {
  id: string;
  orderReference: string;
  dailyCounter: number;
  status: OrderStatus;
  totalAmount: number;
  paymentMethod: string;
  createdAt: string;
  estimatedDeliveryTime: string;
  review?: { id: string } | null;
  restaurant: {
    id: string;
    name: string;
    businessType?: string;
    logo?: string | null;
    address?: string;
    latitude?: number;
    longitude?: number;
  };
  fulfillmentType?: 'DELIVERY' | 'PICKUP';
  noDriversAvailable?: boolean;
  address: {
    street: string;
    number: string;
    neighborhood: string;
    reference?: string | null;
  } | null;
  cancelledBy?: string | null;
};

type CustomerOrderDetail = {
  id: string;
  orderReference: string;
  dailyCounter: number;
  status: OrderStatus;
  totalAmount: number;
  subtotal: number;
  taxAmount: number;
  serviceFee: number;
  deliveryFee: number;
  promoCode?: string | null;
  promoDiscountAmount?: number | null;
  paymentMethod: SupportedPaymentMethod;
  paymentStatus: string;
  estimatedDeliveryTime: string;
  etaExtendedMinutes?: number;
  lastDriverLatitude?: number | null;
  lastDriverLongitude?: number | null;
  lastDriverLocationAt?: string | null;
  preparationDeadlineAt?: string | null;
  notes?: string | null;
  handoverPin?: string | null;
  deliveryPin?: string | null;
  pickupPin?: string | null;
  createdAt: string;
  review?: { id: string } | null;
  restaurant: {
    id: string;
    name: string;
    businessType?: string;
    logo?: string | null;
    contactPhone: string;
    address?: string;
    latitude?: number;
    longitude?: number;
  };
  driver?: {
    id: string;
    user: {
      name: string;
      phone: string;
    };
  } | null;
  address: {
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
    reference?: string | null;
    latitude: number;
    longitude: number;
  };
  items: Array<{
    id: string;
    quantity: number;
    price: number;
    sellBy?: string;
    weightG?: number | null;
    unitPrice?: number | null;
    specialInstructions?: string | null;
    product: {
      id: string;
      name: string;
      image?: string | null;
    };
  }>;
  tracking: Array<{
    id: string;
    status: OrderStatus;
    notes?: string | null;
    createdAt: string;
  }>;
  cancellationReason?: string | null;
  cancelledBy?: string | null;
  noDriversAvailable?: boolean;
  fulfillmentType?: 'DELIVERY' | 'PICKUP';
  scheduledDeliveryAt?: string | null;
  scheduledDeliveryCustomerAcceptedAt?: string | null;
};

type PaginatedOrdersResponse = {
  success: true;
  data: {
    items: CustomerOrderListItem[];
    total: number;
    page: number;
    limit: number;
    hasMore: boolean;
  };
};

type TransientNotice = {
  id: string;
  title: string;
  description: string;
  tone: 'success' | 'danger' | 'info';
  requiresAcknowledgement?: boolean;
  dismissible?: boolean;
  orderId?: string;
  paymentMethod?: string;
  orderReference?: string;
};

const defaultApiBase = '/api';
const storageKey = 'sadel.customer';

const persistentNoticeStorageKey = `${storageKey}.persistent-notice`;

const defaultCheckoutForm: CheckoutForm = {
  street: '',
  number: '',
  neighborhood: '',
  city: '',
  state: '',
  zipCode: '',
  country: 'MX',
  reference: '',
  latitude: '19.4326',
  longitude: '-99.1332',
  paymentMethod: null,
  notes: '',
  storeNotes: '',
  promoCode: '',
};

function getUserLocationQuery(): string {
  if (typeof window === 'undefined') return '';
  try {
    const locStr = window.localStorage.getItem('userLocation');
    if (locStr) {
      const loc = JSON.parse(locStr);
      if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number' && isFinite(loc.latitude) && isFinite(loc.longitude)) {
        return `?latitude=${encodeURIComponent(loc.latitude)}&longitude=${encodeURIComponent(loc.longitude)}`;
      }
    }
  } catch (e) {}
  return '';
}

function CarouselOrGrid({
  isCarousel,
  children,
  gridClassName = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3',
}: {
  isCarousel: boolean;
  children: React.ReactNode;
  gridClassName?: string;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(1);
  const [thumbPct, setThumbPct] = useState(100);

  const updateArrows = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const tolerance = 4;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanLeft(el.scrollLeft > tolerance);
    setCanRight(el.scrollLeft < maxScroll - tolerance);
    setHasOverflow(maxScroll > tolerance);
    setScrollProgress(maxScroll > 0 ? Math.min(1, Math.max(0, el.scrollLeft / maxScroll)) : 1);
    setThumbPct(maxScroll > 0 ? Math.min(100, (el.clientWidth / el.scrollWidth) * 100) : 100);
  }, []);

  useEffect(() => {
    if (!isCarousel) return;
    const el = scrollRef.current;
    if (!el) return;
    updateArrows();
    el.addEventListener('scroll', updateArrows, { passive: true });
    window.addEventListener('resize', updateArrows);
    return () => {
      el.removeEventListener('scroll', updateArrows);
      window.removeEventListener('resize', updateArrows);
    };
  }, [isCarousel, updateArrows]);

  if (!isCarousel) {
    return <div className={gridClassName}>{children}</div>;
  }

  const scrollByAmount = (dir: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 260, behavior: 'smooth' });
  };

  return (
    <div>
      <div className="relative">
        <div
          ref={scrollRef}
          style={{
            // Fundido estable en el borde derecho: aplicar SIEMPRE el gradiente
            // (sin oscilar entre montado/desmontado según canRight) evita el
            // repintado/parpadeo del mask en Safari/iOS al hacer scroll.
            WebkitMaskImage: 'linear-gradient(to right, black 88%, transparent 100%)',
            maskImage: 'linear-gradient(to right, black 88%, transparent 100%)',
          }}
          className="flex gap-3 overflow-x-auto pb-2 scroll-smooth snap-x snap-proximity [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {children}
          <div className="w-4 shrink-0 sm:w-8" />
        </div>
        <button
          type="button"
          aria-label="Ver más productos"
          onClick={() => scrollByAmount(1)}
          className={`absolute right-3 top-1/2 z-20 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-neutral-600 shadow-lg shadow-black/10 ring-1 ring-black/5 backdrop-blur transition-all duration-200 hover:bg-white hover:text-neutral-900 active:scale-90 sm:flex ${canRight ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
        </button>
        <button
          type="button"
          aria-label="Ver productos anteriores"
          onClick={() => scrollByAmount(-1)}
          className={`absolute left-3 top-1/2 z-20 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-neutral-600 shadow-lg shadow-black/10 ring-1 ring-black/5 backdrop-blur transition-all duration-200 hover:bg-white hover:text-neutral-900 active:scale-90 sm:flex ${canLeft ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
        </button>
      </div>
      {hasOverflow && (
        <div
          className="mx-1 mt-1.5 h-[3px] rounded-full bg-black/[0.06] dark:bg-white/10"
          aria-hidden="true"
        >
          <div
            className="relative h-full rounded-full bg-neutral-900/60 dark:bg-white/60"
            style={{ width: `${thumbPct}%`, left: `${scrollProgress * (100 - thumbPct)}%` }}
          />
        </div>
      )}
    </div>
  );
}

type CustomerProduct = PublicRestaurantDetail['categories'][number]['products'][number];

const StockBadge = memo(function StockBadge({ avail }: { avail: { available: boolean; lowStock: boolean } }) {
  if (!avail.available) {
    return (
      <div className="absolute bottom-1.5 left-1.5 z-10 flex items-center gap-1 rounded-full bg-neutral-900/90 px-2 py-0.5 text-[9px] font-bold text-white shadow-sm">
        Agotado
      </div>
    );
  }
  if (avail.lowStock) {
    return (
      <div className="absolute bottom-1.5 left-1.5 z-10 flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[9px] font-bold text-white shadow-sm">
        Pocas unidades
      </div>
    );
  }
  return null;
}, (previous, next) => (
  previous.avail.available === next.avail.available &&
  previous.avail.lowStock === next.avail.lowStock
));

// Keep the component type stable across storefront/cart renders so React can
// preserve image elements instead of remounting the entire product grid.
function ProductImage({
  product,
  carouselIndex,
  imgClassName = '',
  onClick,
  eager = false,
}: {
  product: CustomerProduct;
  carouselIndex?: number | undefined;
  imgClassName?: string;
  onClick?: React.MouseEventHandler;
  eager?: boolean;
}) {
  const images = product.images?.length ? product.images : [];
  const src = images.length > 1 && typeof carouselIndex === 'number' ? images[carouselIndex % images.length] : product.image;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <div className="wl-product-placeholder"><Utensils aria-hidden="true" /><span>Fotografía no disponible</span></div>;

  return (
    <div className="h-full w-full overflow-hidden" style={{ transform: `scale(${(product.imageZoom ?? 100) / 100})`, transformOrigin: 'center center' }}>
      <img
        src={src}
        alt={product.name}
        onError={() => setFailed(true)}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable={false}
        onClick={onClick}
        className={`h-full w-full object-contain transition duration-300 ${imgClassName}`}
        style={{ objectPosition: product.imagePosition || undefined }}
      />
    </div>
  );
}

function getProductAvailability(p: { trackStock?: boolean; stock?: number; lowStockThreshold?: number; isAvailable?: boolean }) {
  const available = p.isAvailable !== false;
  return { available, lowStock: false, maxQty: available ? Number.POSITIVE_INFINITY : 0, tracked: false };
}

type MenuActions = {
  addToCart: (product: CustomerProduct) => void;
  openProductPreview: (product: CustomerProduct) => void;
  decreaseQuantityForProduct: (productId: string) => void;
  updateCartItem: (id: string, patch: Partial<Pick<CartItem, 'quantity' | 'specialInstructions'>>) => void;
};

// Drawer state and other cart items do not rebuild the category tree.
const MenuCategories = memo(function MenuCategories({ categories, businessType, menuLayout, menuTab, categorySectionRefs, mounted, restaurantId, carouselIndexMap, setCarouselIndexMap, addToCart, openProductPreview, decreaseQuantityForProduct, updateCartItem }: MenuActions & {
  categories: PublicRestaurantDetail['categories'];
  businessType: PublicRestaurantDetail['businessType'];
  menuLayout: 'cards' | 'list';
  menuTab: string;
  categorySectionRefs: React.MutableRefObject<Record<string, HTMLElement | null>>;
  mounted: boolean;
  restaurantId: string;
  carouselIndexMap: Record<string, number>;
  setCarouselIndexMap: React.Dispatch<React.SetStateAction<Record<string, number>>>;
}) {
  return <>{categories.filter(category => menuTab === 'promos' ? category.id === '__promotions__' : category.id !== '__promotions__').map((category) => {
                const isPromotions = category.id === '__promotions__';
                const isPromoCarousel = false;
                const isListLayout = menuLayout === 'list';
                const isStore = !isRestaurant(businessType);
                const isLargeCategory = isStore && !isPromotions && category.products.length > 4;
                return (
                <section
                  key={category.id}
                  id={category.id}
                  ref={(node) => {
                    categorySectionRefs.current[category.id] = node;
                  }}
                  className={`wl-category scroll-mt-[184px] mb-10 px-0 py-0 md:scroll-mt-[184px] ${isListLayout ? 'wl-category-list-layout' : ''}`}
                >
                  <div className="wl-section-heading"><h2>{category.name}</h2><span className="wl-category-product-count">{category.products.length} {category.products.length === 1 ? 'producto' : 'productos'}</span></div>

                  <div className={!isListLayout && (isPromoCarousel || isLargeCategory) ? "relative" : "overflow-hidden"}>
                    <CarouselOrGrid
                      isCarousel={false}
                      gridClassName={isListLayout ? 'wl-products-list' : 'wl-products-grid'}
                    >
                    {category.products.map((product) => (
                      isListLayout
                        ? <MenuProductRow key={product.id} product={product} mounted={mounted} restaurantId={restaurantId} carouselIndex={carouselIndexMap[product.id]} setCarouselIndexMap={setCarouselIndexMap} addToCart={addToCart} openProductPreview={openProductPreview} decreaseQuantityForProduct={decreaseQuantityForProduct} updateCartItem={updateCartItem} />
                        : <MenuProductCard key={product.id} product={product} isPromoCarousel={isPromoCarousel} isLargeCategory={isLargeCategory} isStore={isStore} mounted={mounted} restaurantId={restaurantId} carouselIndex={carouselIndexMap[product.id]} setCarouselIndexMap={setCarouselIndexMap} addToCart={addToCart} openProductPreview={openProductPreview} decreaseQuantityForProduct={decreaseQuantityForProduct} updateCartItem={updateCartItem} />
                    ))}
                    </CarouselOrGrid>

                  </div>
                </section>
                );
              })}</>;
});

const MenuProductRow = memo(function MenuProductRow({ product, mounted, restaurantId, carouselIndex, setCarouselIndexMap, addToCart, openProductPreview, decreaseQuantityForProduct, updateCartItem }: MenuActions & {
  product: CustomerProduct;
  mounted: boolean;
  restaurantId: string;
  carouselIndex: number | undefined;
  setCarouselIndexMap: React.Dispatch<React.SetStateAction<Record<string, number>>>;
}) {
  const quantity = useCartStore(state => menuProductQuantity(state, mounted, restaurantId, product.id));
  const avail = getProductAvailability(product);
  const multiBuy = getMultiBuyInfo(product);
  const images = product.images || [];
  const activeImageIndex = carouselIndex ?? 0;
  const moveImage = (direction: number) => {
    setCarouselIndexMap((previous) => {
      const current = previous[product.id] || 0;
      return { ...previous, [product.id]: (current + direction + images.length) % images.length };
    });
  };
  return (
    <article id={product.id} data-wl-product className="wl-product-row">
      <div className="wl-product-row-media">
        {product.image ? (
          <>
            <ProductImage product={product} carouselIndex={carouselIndex} />
            {images.length > 1 && (
              <>
                <button type="button" aria-label={`Imagen anterior de ${product.name}`} onClick={(event) => { event.stopPropagation(); moveImage(-1); }} className="wl-product-row-carousel is-prev">‹</button>
                <button type="button" aria-label={`Siguiente imagen de ${product.name}`} onClick={(event) => { event.stopPropagation(); moveImage(1); }} className="wl-product-row-carousel is-next">›</button>
                <div className="wl-product-row-dots" aria-hidden="true">
                  {images.map((_, index) => <span key={index} className={index === activeImageIndex ? 'is-active' : ''} />)}
                </div>
              </>
            )}
          </>
        ) : (
          <div className="wl-product-placeholder"><Utensils aria-hidden="true" /><span>Sin fotografía</span></div>
        )}
        {multiBuy.isMultiBuy && (
          <div className="wl-product-row-badge is-multi">{multiBuy.buy}x{multiBuy.pay}</div>
        )}
        <StockBadge avail={avail} />
      </div>
      <div className="wl-product-row-body">
        <div className="wl-product-row-copy">
          <h3>{product.name}</h3>
          {product.description && (
            <button type="button" className="wl-product-description-trigger" onClick={() => openProductPreview(product)} aria-label={`Ver detalle de ${product.name}`}>
              <span>{product.description}</span>
            </button>
          )}
        </div>
        <div className="wl-product-row-footer">
          <div className="wl-product-row-price">
            {product.sellBy === 'WEIGHT' ? (
              <span>{formatCurrency(product.unitPrice || product.price)}<small>/kg</small></span>
            ) : multiBuy.isMultiBuy ? (
              <div className="wl-product-row-multibuy">
                <span>{formatCurrency(multiBuy.basePrice)}</span>
              </div>
            ) : product.discountPrice ? (
              <div className="wl-product-row-compare">
                <span className="is-discount">{formatCurrency(product.discountPrice)}</span>
                <span className="is-old">{formatCurrency(product.price)}</span>
              </div>
            ) : (
              <span>{formatCurrency(product.price)}</span>
            )}
          </div>
          <div className="wl-product-row-action">
            {quantity > 0 ? (
              <div className="wl-product-row-stepper" role="group" aria-label={`Cantidad de ${product.name}`}>
                <button type="button" onClick={() => { if (product.optionGroups?.length) { decreaseQuantityForProduct(product.id); } else { updateCartItem(product.id, { quantity: quantity - 1 }); } }} aria-label={`Quitar una unidad de ${product.name}`}>
                  {quantity === 1 ? <Trash2 aria-hidden="true" /> : <Minus aria-hidden="true" strokeWidth={2.5} />}
                </button>
                <span>{quantity}</span>
                <button type="button" onClick={() => addToCart(product)} disabled={!avail.available || (avail.tracked && quantity >= avail.maxQty)} aria-label={`Agregar una unidad de ${product.name}`}>
                  <Plus aria-hidden="true" strokeWidth={2.5} />
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => addToCart(product)} disabled={!avail.available} className="wl-product-row-add" aria-label={`Agregar ${product.name} al carrito`}>
                Agregar
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
});

const MenuProductCard = memo(function MenuProductCard({ product, isPromoCarousel, isLargeCategory, isStore, mounted, restaurantId, carouselIndex, setCarouselIndexMap, addToCart, openProductPreview, decreaseQuantityForProduct, updateCartItem }: MenuActions & {
  product: CustomerProduct;
  isPromoCarousel: boolean;
  isLargeCategory: boolean;
  isStore: boolean;
  mounted: boolean;
  restaurantId: string;
  carouselIndex: number | undefined;
  setCarouselIndexMap: React.Dispatch<React.SetStateAction<Record<string, number>>>;
}) {
  const quantity = useCartStore(state => menuProductQuantity(state, mounted, restaurantId, product.id));
  const avail = getProductAvailability(product);
  const carouselIndexMap = { [product.id]: carouselIndex };
  return (
isPromoCarousel ? (
                          <article id={product.id} key={product.id} data-wl-product className="group w-32 shrink-0 snap-start overflow-hidden rounded-2xl border border-black/[0.04] bg-white transition-all duration-300 shadow-[0_2px_8px_rgba(0,0,0,0.02)] hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] active:scale-[0.98] dark:border-zinc-800 dark:bg-neutral-900">

                            <div className="relative h-20 w-full overflow-hidden">
                              {product.image ? (
                                <div className="h-full w-full transition-transform duration-300 group-hover:scale-105">
                                  <ProductImage product={product} />
                                </div>
                              ) : (
                                <div className="flex h-20 w-full items-center justify-center bg-gradient-to-br from-neutral-100 to-neutral-200 dark:from-zinc-800 dark:to-zinc-900">
                                  <svg className="h-6 w-6 text-neutral-400 dark:text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607zM13.5 10.5h-3" />
                                  </svg>
                                </div>
                              )}
                              {getMultiBuyInfo(product).isMultiBuy && (
                                <span className="wl-product-card-badge">{getMultiBuyInfo(product).buy}x{getMultiBuyInfo(product).pay}</span>
                              )}
                              <StockBadge avail={avail} />
                            </div>
                            <div className="px-1.5 pb-1.5 pt-1">
                              <h3 className="truncate text-[11px] font-bold leading-tight text-neutral-900 dark:text-white">{product.name}</h3>
                              {product.sellBy === 'WEIGHT' ? (
                                <p className="mt-0.5 text-[11px] font-bold text-neutral-900 dark:text-white">{formatCurrency(product.unitPrice || product.price)}/kg</p>
                              ) : getMultiBuyInfo(product).isMultiBuy ? (
                                <p className="mt-0.5 text-xs font-bold text-neutral-900 dark:text-white">{formatCurrency(getMultiBuyInfo(product).basePrice)}</p>
                              ) : product.discountPrice ? (
                                <div className="mt-0.5 flex items-baseline gap-1">
                                  <span className="text-xs font-bold text-rose-600">{formatCurrency(product.discountPrice)}</span>
                                  <span className="text-[9px] text-neutral-400 line-through dark:text-zinc-500">{formatCurrency(product.price)}</span>
                                </div>
                              ) : (
                                <p className="mt-0.5 text-xs font-bold text-neutral-900 dark:text-white">{formatCurrency(product.price)}</p>
                              )}
                              {product.discountPrice && (
                                <span className="mt-0.5 inline-block rounded-full bg-emerald-50 px-1 py-0.5 text-[8px] font-bold text-emerald-600 dark:bg-emerald-500/10">
                                  -{formatCurrency(product.price - product.discountPrice)}
                                </span>
                              )}
                              <div className="mt-1.5">
                                {quantity > 0 ? (
                                  <div className="flex w-fit items-center gap-0.5 rounded-lg border border-black/[0.06] bg-neutral-50 p-0.5 dark:border-zinc-700 dark:bg-neutral-800">
                                    <button type="button" onClick={() => { if (product.optionGroups?.length) { decreaseQuantityForProduct(product.id); } else { updateCartItem(product.id, { quantity: quantity - 1 }); } }} className="flex h-5 w-5 items-center justify-center rounded-md text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700" aria-label={`Quitar una unidad de ${product.name}`}>
                                      {quantity === 1 ? (
                                        <Trash2 className="h-2.5 w-2.5 text-red-500" />
                                      ) : (
                                        <Minus className="h-2 w-2" strokeWidth={2.5} />
                                      )}
                                    </button>
                                    <span className="flex h-5 w-5 items-center justify-center text-[10px] font-bold text-neutral-900 dark:text-white">{quantity}</span>
                                    <button type="button" onClick={() => addToCart(product)} disabled={!avail.available || (avail.tracked && quantity >= avail.maxQty)} className="flex h-5 w-5 items-center justify-center rounded-md text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed" aria-label={`Agregar una unidad de ${product.name}`}>
                                      <Plus className="h-2 w-2" strokeWidth={2.5} />
                                    </button>
                                  </div>
                                ) : (
                                  <button type="button" onClick={() => addToCart(product)} disabled={!avail.available} className="w-full rounded-lg bg-neutral-900 py-1.5 text-[10px] font-bold text-white transition hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400 dark:bg-white dark:text-neutral-950 dark:hover:bg-zinc-200 dark:disabled:bg-neutral-800 dark:disabled:text-zinc-600">
                                    Agregar
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        ) : isLargeCategory ? (
                          <article id={product.id} key={product.id} data-wl-product className="w-[42vw] shrink-0 snap-start sm:w-52 overflow-hidden rounded-2xl border border-black/[0.04] bg-white transition-all duration-300 shadow-[0_2px_12px_rgba(0,0,0,0.02)] hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] dark:border-zinc-800 dark:bg-neutral-900">
                            <div className="flex h-full flex-col">
                              <div
                                className="relative aspect-square overflow-hidden bg-neutral-50 cursor-pointer dark:bg-neutral-900"
                                onClick={() => openProductPreview(product)}
                              >
                                {product.image ? (
                                  <div className="h-full w-full transition-transform duration-300 hover:scale-105">
                                    <ProductImage product={product} carouselIndex={carouselIndexMap[product.id]} />
                                  </div>
                                ) : (
                                  <div className="h-full w-full bg-gradient-to-br from-neutral-100 to-neutral-200 dark:from-zinc-800 dark:to-zinc-900" />
                                )}
                                {getMultiBuyInfo(product).isMultiBuy && (
                                  <span className="wl-product-card-badge">{getMultiBuyInfo(product).buy}x{getMultiBuyInfo(product).pay}</span>
                                )}
                                <StockBadge avail={avail} />
                              </div>
                              <div className="flex flex-1 flex-col p-3">
<h3 className="text-sm font-bold leading-snug text-neutral-900 line-clamp-2 dark:text-white">{product.name}</h3>
                                {product.sellBy === 'WEIGHT' ? (
                                  <p className="mt-1 text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">
                                    {formatCurrency(product.unitPrice || product.price)}
                                    <span className="ml-1 text-xs font-bold text-neutral-400 dark:text-zinc-500">/kg</span>
                                  </p>
                                ) : getMultiBuyInfo(product).isMultiBuy ? (
                                  <p className="mt-1 text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">{formatCurrency(getMultiBuyInfo(product).basePrice)}</p>
                                ) : product.discountPrice ? (
                                  <div className="mt-1 flex items-baseline gap-2">
                                    <span className="text-base font-black tracking-[-0.02em] text-rose-600">{formatCurrency(product.discountPrice)}</span>
                                    <span className="text-[11px] font-semibold text-neutral-400 line-through dark:text-zinc-500">{formatCurrency(product.price)}</span>
                                  </div>
                                ) : (
                                  <p className="mt-1 text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">{formatCurrency(product.price)}</p>
                                )}
                                {product.description && (
                                  <div className="mt-1.5">
                                    <button type="button" className="wl-product-description-trigger text-[11px] text-neutral-500 dark:text-zinc-400" onClick={() => openProductPreview(product)} aria-label={`Ver detalle de ${product.name}`}><span className="line-clamp-2 leading-snug">{product.description}</span></button>
                                  </div>
                                )}
                                <div className="mt-auto pt-3">
                                  {quantity > 0 ? (
                                    <div className="flex w-fit items-center gap-0.5 rounded-full border border-black/[0.06] bg-neutral-50 p-0.5 dark:border-zinc-700 dark:bg-neutral-800">
                                      <button type="button" onClick={() => { if (product.optionGroups?.length) { decreaseQuantityForProduct(product.id); } else { updateCartItem(product.id, { quantity: quantity - 1 }); } }} className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700" aria-label={`Quitar una unidad de ${product.name}`}>
                                        {quantity === 1 ? (
                                          <Trash2 className="h-3 w-3 text-red-500" />
                                        ) : (
                                          <Minus className="h-3 w-3" strokeWidth={2.5} />
                                        )}
                                      </button>
                                      <span className="flex h-7 w-7 items-center justify-center text-xs font-bold text-neutral-900 dark:text-white">{quantity}</span>
                                      <button type="button" onClick={() => addToCart(product)} disabled={!avail.available || (avail.tracked && quantity >= avail.maxQty)} className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed" aria-label={`Agregar una unidad de ${product.name}`}>
                                        <Plus className="h-3 w-3" strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button type="button" onClick={() => addToCart(product)} disabled={!avail.available} className="w-full rounded-xl bg-neutral-900 py-2.5 text-[11px] font-bold text-white transition hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400 dark:bg-white dark:text-neutral-950 dark:hover:bg-zinc-200 dark:disabled:bg-neutral-800 dark:disabled:text-zinc-600">
                                      Agregar
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </article>
                        ) : isStore ? (
                          <article id={product.id} key={product.id} data-wl-product className="overflow-hidden rounded-2xl border border-black/[0.04] bg-white transition-all duration-300 shadow-[0_2px_12px_rgba(0,0,0,0.02)] hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] dark:border-zinc-800 dark:bg-neutral-900">
                            <div className="flex h-full flex-col">
                              <div
                                className="relative aspect-square overflow-hidden bg-neutral-50 cursor-pointer dark:bg-neutral-900"
                                onClick={() => openProductPreview(product)}
                              >
                                {product.image ? (
                                  <div className="h-full w-full transition-transform duration-300 hover:scale-105">
                                    <ProductImage product={product} carouselIndex={carouselIndexMap[product.id]} />
                                  </div>
                                ) : (
                                  <div className="h-full w-full bg-gradient-to-br from-neutral-100 to-neutral-200 dark:from-zinc-800 dark:to-zinc-900" />
                                )}
                                {getMultiBuyInfo(product).isMultiBuy && (
                                  <span className="wl-product-card-badge">{getMultiBuyInfo(product).buy}x{getMultiBuyInfo(product).pay}</span>
                                )}
                                <StockBadge avail={avail} />
                              </div>
                              <div className="flex flex-1 flex-col p-3">
                                <h3 className="text-sm font-bold leading-snug text-neutral-900 line-clamp-2 dark:text-white">{product.name}</h3>
                                {product.sellBy === 'WEIGHT' ? (
                                  <p className="mt-1 text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">
                                    {formatCurrency(product.unitPrice || product.price)}
                                    <span className="ml-1 text-xs font-bold text-neutral-400 dark:text-zinc-500">/kg</span>
                                  </p>
                                ) : getMultiBuyInfo(product).isMultiBuy ? (
                                  <p className="mt-1 text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">{formatCurrency(getMultiBuyInfo(product).basePrice)}</p>
                                ) : product.discountPrice ? (
                                  <div className="mt-1 flex items-baseline gap-2">
                                    <span className="text-base font-black tracking-[-0.02em] text-rose-600">{formatCurrency(product.discountPrice)}</span>
                                    <span className="text-[11px] font-semibold text-neutral-400 line-through dark:text-zinc-500">{formatCurrency(product.price)}</span>
                                  </div>
                                ) : (
                                  <p className="mt-1 text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">{formatCurrency(product.price)}</p>
                                )}
                                {product.description && (
                                  <div className="mt-1.5">
                                    <button type="button" className="wl-product-description-trigger text-[11px] text-neutral-500 dark:text-zinc-400" onClick={() => openProductPreview(product)} aria-label={`Ver detalle de ${product.name}`}><span className="line-clamp-2 leading-snug">{product.description}</span></button>
                                  </div>
                                )}
                                <div className="mt-auto pt-3">
                                  {quantity > 0 ? (
                                    <div className="flex w-fit items-center gap-0.5 rounded-full border border-black/[0.06] bg-neutral-50 p-0.5 dark:border-zinc-700 dark:bg-neutral-800">
                                      <button type="button" onClick={() => { if (product.optionGroups?.length) { decreaseQuantityForProduct(product.id); } else { updateCartItem(product.id, { quantity: quantity - 1 }); } }} className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700" aria-label={`Quitar una unidad de ${product.name}`}>
                                        {quantity === 1 ? (
                                          <Trash2 className="h-3 w-3 text-red-500" />
                                        ) : (
                                          <Minus className="h-3 w-3" strokeWidth={2.5} />
                                        )}
                                      </button>
                                      <span className="flex h-7 w-7 items-center justify-center text-xs font-bold text-neutral-900 dark:text-white">{quantity}</span>
                                      <button type="button" onClick={() => addToCart(product)} disabled={!avail.available || (avail.tracked && quantity >= avail.maxQty)} className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed" aria-label={`Agregar una unidad de ${product.name}`}>
                                        <Plus className="h-3 w-3" strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button type="button" onClick={() => addToCart(product)} disabled={!avail.available} className="w-full rounded-xl bg-neutral-900 py-2.5 text-[11px] font-bold text-white transition hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400 dark:bg-white dark:text-neutral-950 dark:hover:bg-zinc-200 dark:disabled:bg-neutral-800 dark:disabled:text-zinc-600">
                                      Agregar
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </article>
                        ) : (
                          <article id={product.id} key={product.id} data-wl-product className="overflow-hidden rounded-2xl border border-black/[0.04] bg-white transition-all duration-200 shadow-[0_1px_3px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.06)] dark:border-zinc-800 dark:bg-neutral-900">
                            <div className="flex gap-3 p-3">
                              <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl sm:h-28 sm:w-28">
                                {product.image ? (
                                  <>
                                    <ProductImage product={product} carouselIndex={carouselIndexMap[product.id]} />
                                    {(product.images?.length ?? 0) > 1 && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setCarouselIndexMap((prev) => {
                                              const images = product.images || [];
                                              const current = prev[product.id] || 0;
                                              return { ...prev, [product.id]: (current - 1 + images.length) % images.length };
                                            });
                                          }}
                                          className="absolute left-1 top-1/2 z-10 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/70 text-[10px] text-neutral-700 shadow-sm transition hover:bg-white"
                                        >
                                          ‹
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setCarouselIndexMap((prev) => {
                                              const images = product.images || [];
                                              const current = prev[product.id] || 0;
                                              return { ...prev, [product.id]: (current + 1) % images.length };
                                            });
                                          }}
                                          className="absolute right-1 top-1/2 z-10 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/70 text-[10px] text-neutral-700 shadow-sm transition hover:bg-white"
                                        >
                                          ›
                                        </button>
                                        <div className="absolute bottom-1 left-1/2 z-10 flex -translate-x-1/2 gap-1">
                                          {(product.images || []).map((_, idx) => (
                                            <span
                                              key={idx}
                                              className={`h-1 rounded-full transition-all ${idx === (carouselIndexMap[product.id] || 0) ? 'w-3 bg-white' : 'w-1 bg-white/60'}`}
                                            />
                                          ))}
                                        </div>
                                      </>
                                    )}
                                  </>
                                ) : (
                                  <div className="wl-product-placeholder"><Utensils aria-hidden="true" /><span>Sin fotografía</span></div>
                                )}
                                {getMultiBuyInfo(product).isMultiBuy && (
                                  <span className="wl-product-card-badge">{getMultiBuyInfo(product).buy}x{getMultiBuyInfo(product).pay}</span>
                                )}
                                <StockBadge avail={avail} />
                              </div>
                              <div className="wl-product-content flex min-w-0 flex-1 flex-col">
                                <div className="wl-product-copy flex flex-col gap-0.5">
                                  <h3 className="wl-product-list-title text-lg font-black leading-tight text-neutral-950 dark:text-white">{product.name}</h3>
                                  {product.description && (
                                    <button type="button" className="wl-product-description-trigger text-xs text-neutral-500 dark:text-zinc-400" onClick={() => openProductPreview(product)} aria-label={`Ver detalle de ${product.name}`}><span className="line-clamp-2 leading-relaxed">{product.description}</span></button>
                                  )}
                                </div>
                                <div className="wl-product-purchase">
                                  <div className="wl-product-price">
                                    {product.sellBy === 'WEIGHT' ? (
                                      <p className="text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">
                                        {formatCurrency(product.unitPrice || product.price)}
                                        <span className="ml-1 text-xs font-bold text-neutral-400 dark:text-zinc-500">/kg</span>
                                      </p>
                                    ) : getMultiBuyInfo(product).isMultiBuy ? (
                                      <span className="text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">{formatCurrency(getMultiBuyInfo(product).basePrice)}</span>
                                    ) : product.discountPrice ? (
                                      <div className="flex items-baseline gap-1.5">
                                        <span className="text-base font-black tracking-[-0.02em] text-rose-600">{formatCurrency(product.discountPrice)}</span>
                                        <span className="text-xs text-neutral-400 line-through dark:text-zinc-500">{formatCurrency(product.price)}</span>
                                      </div>
                                    ) : (
                                      <span className="text-base font-black tracking-[-0.02em] text-neutral-950 dark:text-white">{formatCurrency(product.price)}</span>
                                    )}
                                  </div>
                                <div className="wl-product-actions">
                                  {quantity > 0 ? (
                                    <div className="wl-product-stepper" role="group" aria-label={`Cantidad de ${product.name}`}>
                                      <button type="button" onClick={() => { if (product.optionGroups?.length) { decreaseQuantityForProduct(product.id); } else { updateCartItem(product.id, { quantity: quantity - 1 }); } }} className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700" aria-label={`Quitar una unidad de ${product.name}`}>
                                        {quantity === 1 ? (
                                          <Trash2 className="h-3 w-3 text-red-500" />
                                        ) : (
                                          <Minus className="h-3 w-3" strokeWidth={2.5} />
                                        )}
                                      </button>
                                      <span className="flex h-7 w-7 items-center justify-center text-xs font-bold text-neutral-900 dark:text-white">{quantity}</span>
                                      <button type="button" onClick={() => addToCart(product)} disabled={!avail.available || (avail.tracked && quantity >= avail.maxQty)} className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed" aria-label={`Agregar una unidad de ${product.name}`}>
                                        <Plus className="h-3 w-3" strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  ) : (
                                    <button type="button" onClick={() => addToCart(product)} disabled={!avail.available} className="wl-product-add rounded-xl bg-neutral-900 px-5 py-2.5 text-[11px] font-bold text-white transition hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400 dark:bg-white dark:text-neutral-950 dark:hover:bg-zinc-200 dark:disabled:bg-neutral-800 dark:disabled:text-zinc-600" aria-label={`Agregar ${product.name} al carrito`}>
                                      <CartIcon aria-hidden="true" strokeWidth={2} />
                                      <span>Agregar</span>
                                    </button>
                                  )}
                                </div>
                                </div>
                              </div>
                            </div>
                          </article>
                        )
  );
});

function OrderSummaryItemImage({ image }: { image?: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [image]);
  if (!image || failed) {
    return (
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-neutral-400 dark:bg-zinc-800 dark:text-zinc-500">
        <ShoppingBag className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </span>
    );
  }
  return (
    <img
      src={image}
      alt=""
      loading="lazy"
      className="h-12 w-12 shrink-0 rounded-xl bg-neutral-100 object-cover dark:bg-zinc-800"
      onError={() => setFailed(true)}
    />
  );
}

export default function RestaurantPage({
  searchParams,
  initialRestaurant,
  initialBanners,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
  initialRestaurant?: PublicRestaurantDetail | null;
  initialBanners: MenuPromotion[];
}) {
  // En Next 15+ params/searchParams son Promises en client components: se
  // 'desenvuelven' con use() (un solo resultado, estable entre renders).
  const urlParams = { restaurantId: WINGSLAB_BUSINESS.restaurantId };
  const urlSearchParams = searchParams ? use(searchParams) : undefined;
  const [apiBase, setApiBase] = useState(defaultApiBase);
  const [cardPaymentsEnabled, setCardPaymentsEnabled] = useState(false);
  const [token, setToken] = useState('');
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(null);
  const [showMaxCashModal, setShowMaxCashModal] = useState(false);
  const [showGpsCashModal, setShowGpsCashModal] = useState(false);
  const [rawRestaurant, setRawRestaurant] = useState<PublicRestaurantDetail | null>(initialRestaurant ?? null);

  const restaurant = useMemo(() => {
    if (!rawRestaurant) return null;

    let isAdult = true;
    if (sessionUser?.dateOfBirth) {
      const today = new Date();
      const birthDate = new Date(sessionUser.dateOfBirth);
      let age = today.getFullYear() - birthDate.getFullYear();
      const m = today.getMonth() - birthDate.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      isAdult = age >= 18;
    }

    const processedCategories = rawRestaurant.categories
      .map((category) => ({
        ...category,
        products: category.products.filter((p) => !p.isAdultOnly || isAdult),
      }))
      .filter((category) => category.products.length > 0);

    const promotedProducts = processedCategories.flatMap((c) =>
      c.products.filter((p) => p.discountPrice != null || getMultiBuyInfo(p).isMultiBuy)
    );

    const categories = promotedProducts.length > 0
      ? [
          { id: '__promotions__', name: 'Promociones', products: promotedProducts },
          ...processedCategories,
        ]
      : processedCategories;

    const isWingsLab = rawRestaurant.id === WINGSLAB_BUSINESS.restaurantId;
    return {
      ...(isWingsLab ? sanitizePublicRestaurantProfile(rawRestaurant) : rawRestaurant),
      categories,
    };
  }, [rawRestaurant, sessionUser?.dateOfBirth]);

  const [productSearchQuery, setProductSearchQuery] = useState('');
  const [menuTab, setMenuTab] = useState<'home' | 'promos'>('home');
  const featuredProducts = restaurant?.categories.find(category => category.id === '__promotions__')?.products ?? [];

  const filteredRestaurant = useMemo(() => {
    if (!productSearchQuery.trim() || !restaurant) return restaurant;
    const q = productSearchQuery.trim().toLowerCase();
    const filteredCategories = restaurant.categories
      .map((cat) => ({
        ...cat,
        products: cat.products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q)
        ),
      }))
      .filter((cat) => cat.products.length > 0);
    return filteredCategories.length > 0
      ? { ...restaurant, categories: filteredCategories }
      : null;
  }, [restaurant, productSearchQuery]);

  const searchResults = useMemo(() => {
    if (!productSearchQuery.trim() || !filteredRestaurant) return [];
    const seen = new Set<string>();
    return filteredRestaurant.categories.flatMap((cat) =>
      cat.products
        .filter((p) => {
          if (seen.has(p.id)) return false;
          seen.add(p.id);
          return true;
        })
        .map((p) => ({ ...p, categoryName: cat.name, categoryId: cat.id }))
    );
  }, [filteredRestaurant, productSearchQuery]);

  const [activeOrderListItems, setActiveOrderListItems] = useState<CustomerOrderListItem[]>([]);
  const [activeOrderDetailsMap, setActiveOrderDetailsMap] = useState<Record<string, CustomerOrderDetail>>({});
  const [cancelledOrderNotice, setCancelledOrderNotice] = useState<CustomerOrderDetail | null>(null);
  const activeOrderDetailsMapRef = useRef(activeOrderDetailsMap);
  activeOrderDetailsMapRef.current = activeOrderDetailsMap;
  const [unreadMessagesMap, setUnreadMessagesMap] = useState<Record<string, number>>({});
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [headerIsPinned, setHeaderIsPinned] = useState(false);

  // Chat State
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [loadingChat, setLoadingChat] = useState(false);
  const [sendingChatMessage, setSendingChatMessage] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const notificationOpenFlight = useRef<string | null>(null);
  const openOrderFromNotification = useCallback(async (orderId: string) => {
    if (!orderId || !token || notificationOpenFlight.current === orderId) return;
    notificationOpenFlight.current = orderId;
    try {
      const result = await requestJson<{ success: true; data: CustomerOrderDetail }>({
        apiBase,
        path: `/me/pedidos/${encodeURIComponent(orderId)}`,
        token,
      });
      if (!result?.data) return;
      setActiveOrderDetailsMap(prev => ({ ...prev, [result.data.id]: result.data }));
      setSelectedOrderId(result.data.id);
      setIsDetailModalOpen(true);
      const url = new URL(window.location.href);
      if (url.searchParams.has('orderId')) {
        url.searchParams.delete('orderId');
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {
      // La próxima apertura o sincronización volverá a intentarlo.
    } finally {
      notificationOpenFlight.current = null;
    }
  }, [apiBase, token]);
  useEffect(() => {
    if (!isAuthReady || !token) return;
    const raw = urlSearchParams?.orderId;
    const orderId = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw[0] : '';
    if (orderId) void openOrderFromNotification(orderId);
  }, [isAuthReady, token, urlSearchParams, openOrderFromNotification]);
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onNotificationClick = (event: MessageEvent) => {
      if (event.data?.type !== 'NOTIFICATION_CLICK') return;
      const direct = typeof event.data.orderId === 'string' ? event.data.orderId : '';
      if (direct) { void openOrderFromNotification(direct); return; }
      if (typeof event.data.url === 'string') {
        try {
          const orderId = new URL(event.data.url, window.location.origin).searchParams.get('orderId');
          if (orderId) void openOrderFromNotification(orderId);
        } catch { /* URL inválida: ignorar */ }
      }
    };
    navigator.serviceWorker.addEventListener('message', onNotificationClick);
    return () => navigator.serviceWorker.removeEventListener('message', onNotificationClick);
  }, [openOrderFromNotification]);
  const [toastMsg, setToastMsg] = useState('');
  const [toastType, setToastType] = useState<'success' | 'error'>('success');
  const [isTrackingEnabled, setIsTrackingEnabled] = useState(false);
  const [driverLocation, setDriverLocation] = useState<{ orderId: string; lat: number; lng: number; updatedAt?: string | null } | null>(null);
  const trackingOrderIdRef = useRef<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [sessionClosedOpen, setSessionClosedOpen] = useState(false);
  useEffect(() => {
    if (consumeSessionClosedNotice()) setSessionClosedOpen(true);
  }, []);
  const [cartOwnerConflict, setCartOwnerConflict] = useState<CartOwnerConflict | null>(null);
  const [cartRecoveryPrompt, setCartRecoveryPrompt] = useState<CartRecoveryPrompt>(null);
  const [cartRecoveryBusy, setCartRecoveryBusy] = useState(false);
  const [cartRecoveryRetry, setCartRecoveryRetry] = useState(0);
  const [cartReadyKey, setCartReadyKey] = useState<string | null>(null);
  const [cartExternalSessionChanged, setCartExternalSessionChanged] = useState(false);
  const cartExternalSessionChangedRef = useRef(false);
  const cartRecoveryBusyRef = useRef(false);
  const cartRecoveryOwnersRef = useRef<string[]>([]);
  const handleLogout = useCallback(() => {
    void (async () => {
      const expectedToken = readStoredSession(storageKey).token;
      if (!expectedToken) return;
      try {
        if (await logoutStoredSession(apiBase, storageKey, expectedToken) !== 'closed' || readStoredSession(storageKey).token) return;
        await revokeCustomerPush().catch(() => {});
        setToken('');
        setSessionUser(null);
        window.dispatchEvent(new Event('sadel:session-changed'));
        setSessionClosedOpen(true);
      } catch {
        window.alert('No se pudo confirmar el cierre de sesión. Revisa tu conexión e inténtalo de nuevo; tu sesión sigue activa.');
      }
    })();
  }, [apiBase]);

  const handleLoginSuccess = useCallback((newToken: string, newUser: AuthUser) => {
    // El token pudo rotar durante la bienvenida (p. ej. por otra pestaña o
    // reconciliación de push). Adoptar siempre el vigente de la sesión actual.
    const stored = readStoredSession(storageKey);
    setToken(stored.token || newToken);
    setSessionUser(stored.user || newUser);
    setShowAuthModal(false);

    if (newUser.status && newUser.status !== 'ACTIVE') {
      showTransientNotice({
        key: 'account-suspended-v2',
        title: 'Cuenta suspendida',
        description: 'Tu cuenta ha sido suspendida por incumplimiento de términos y condiciones.',
        tone: 'danger',
        requiresAcknowledgement: true,
        dismissible: false,
      });
    }
  }, []);

  const { playAlert, playLlegue, playChat } = useCustomerSounds();

  const isChatOpenRef = useRef(isChatOpen);
  const selectedOrderIdRef = useRef(selectedOrderId);
  const chatBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    isChatOpenRef.current = isChatOpen;
  }, [isChatOpen]);

  useEffect(() => {
    const handleScroll = () => {
      setHeaderIsPinned(window.scrollY > 0);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    // Check initial position
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    selectedOrderIdRef.current = selectedOrderId;
  }, [selectedOrderId]);

  useEffect(() => {
    if (isChatOpen) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, isChatOpen]);

  const loadChatMessages = useCallback(async (orderId: string) => {
    if (!token) return;
    setLoadingChat(true);
    try {
      const response = await fetch(`${apiBase}/orders/${orderId}/messages`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });
      const data = await response.json();
      if (data.success) {
        setChatMessages(data.messages);
        setUnreadMessagesMap((prev) => {
          if (!prev[orderId]) return prev;
          const copy = { ...prev };
          delete copy[orderId];
          return copy;
        });
      }
    } catch (err) {
      console.error('Error loading chat messages:', err);
    } finally {
      setLoadingChat(false);
    }
  }, [apiBase, token]);

  const sendChatMessage = async () => {
    if (!token || !selectedOrderId || !chatInput.trim() || sendingChatMessage) return;
    const currentInput = chatInput;
    setChatInput('');
    setSendingChatMessage(true);

    try {
      const response = await fetch(`${apiBase}/orders/${selectedOrderId}/messages`, {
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
      } else {
        setChatInput(currentInput);
      }
    } catch (err) {
      console.error('Error sending message:', err);
      setChatInput(currentInput);
    } finally {
      setSendingChatMessage(false);
    }
  };

  const activeOrder = useMemo(() => {
    const item = activeOrderListItems[carouselIndex];
    if (!item) return null;
    return activeOrderDetailsMap[item.id] || null;
  }, [activeOrderListItems, activeOrderDetailsMap, carouselIndex]);
  trackingOrderIdRef.current = activeOrder?.id ?? null;

  useEffect(() => {
    if (carouselIndex >= activeOrderListItems.length && activeOrderListItems.length > 0) {
      setCarouselIndex(activeOrderListItems.length - 1);
    }
  }, [activeOrderListItems.length, carouselIndex]);

  // Posición inicial del repartidor: si el seguimiento se abre cuando el
  // repartidor ya va en ruta, el mapa arranca en su última posición conocida
  // en BD sin esperar el siguiente ping de la APK.
  useEffect(() => {
    if (!isTrackingEnabled) return;
    if (!activeOrder) return;
    const lat = activeOrder.lastDriverLatitude;
    const lng = activeOrder.lastDriverLongitude;
    if (lat == null || lng == null) return;
    const routeStatuses = ['PICKED_UP', 'IN_TRANSIT', 'DRIVER_ARRIVED'];
    if (!routeStatuses.includes(activeOrder.status)) return;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    const incomingTime = Date.parse(activeOrder.lastDriverLocationAt || '');
    setDriverLocation(previous => {
      if (previous?.orderId === activeOrder.id && (!Number.isFinite(incomingTime) || incomingTime <= Date.parse(previous.updatedAt || ''))) return previous;
      return { orderId: activeOrder.id, lat, lng, updatedAt: activeOrder.lastDriverLocationAt };
    });
  }, [activeOrder, isTrackingEnabled]);

  const cartRestaurantId = useCartStore(state => state.restaurantId);
  const cartItems = useCartStore(state => state.items);
  const cartStorageError = useCartStore(state => state.error);
  const addItem = useCartStore(state => state.addItem);
  const decreaseQuantity = useCartStore(state => state.decreaseQuantity);
  const updateCartItemAction = useCartStore(state => state.updateItem);
  const clearCartIfExpected = useCartStore(state => state.clearCartIfExpected);
  const refreshCartItemImages = useCartStore(state => state.refreshItemImages);
  const refreshCartItemPrices = useCartStore(state => state.refreshItemPrices);
  const switchCartOwner = useCartStore(state => state.switchOwner);
  const inspectLegacyOwners = useCartStore(state => state.inspectLegacyOwners);
  const migrateLegacyOwner = useCartStore(state => state.migrateLegacyOwner);
  const skipLegacyOwners = useCartStore(state => state.skipLegacyOwners);
  const cartFlowKey = JSON.stringify([token, sessionUser?.id ?? null]);
  const cartFlowReady = isAuthReady && !cartExternalSessionChanged && cartReadyKey === cartFlowKey;
  const recoveryStore = useMemo(() => ({
    inspectLegacyOwners, migrateLegacyOwner, skipLegacyOwners, switchOwner: switchCartOwner,
    ownerKey: () => useCartStore.getState().ownerKey,
  }), [inspectLegacyOwners, migrateLegacyOwner, skipLegacyOwners, switchCartOwner]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== `${storageKey}.token` && event.key !== `${storageKey}.user`) return;
      // Token and user are separate keys; never interpret an intermediate
      // cross-tab update as an authenticated identity.
      cartExternalSessionChangedRef.current = true;
      setCartExternalSessionChanged(true);
      setCartOwnerConflict(null);
      setCartRecoveryPrompt({ mode: 'error', message: 'La sesión cambió en otra pestaña. Recarga esta página para comprobar tu carrito.' });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!cartStorageError) return;
    setToastType('error');
    setToastMsg(cartStorageError);
  }, [cartStorageError]);
  useEffect(() => {
    return () => {
      if (preConfirmTimerRef.current !== null) {
        window.clearInterval(preConfirmTimerRef.current);
      }
      if (preConfirmCommitTimerRef.current !== null) {
        window.clearTimeout(preConfirmCommitTimerRef.current);
      }
    };
  }, []);
  const cart: CartItem[] = useMemo(
    () => mounted && cartFlowReady && cartRestaurantId === urlParams.restaurantId ? cartItems : [],
    [mounted, cartFlowReady, cartRestaurantId, urlParams.restaurantId, cartItems],
  );

  // El carrito guarda un snapshot de `image` al agregar el producto. Si la
  // imagen se subió con posterioridad (o el producto no la tenía al agregarse),
  // el snapshot queda vacío y el drawer muestra el ícono genérico. Aquí
  // re-hidratamos la imagen faltante con los datos frescos del menú cargado.
  const cartImageSync = useMemo(() => {
    if (!restaurant?.categories?.length) return [];
    const imageByProductId = Object.fromEntries(
      restaurant.categories
        .flatMap((category) => category.products || [])
        .filter((product) => product.image)
        .map((product) => [product.id, product.image] as const)
    ) as Record<string, string>;
    return cartItems
      .filter((item) => !item.image && imageByProductId[item.productId])
      .map((item) => ({
        cartItemId: item.cartItemId,
        image: imageByProductId[item.productId],
      }));
  }, [restaurant, cartItems]);

  useEffect(() => {
    if (cartFlowReady && cartImageSync.length) refreshCartItemImages(cartImageSync);
  }, [cartFlowReady, cartImageSync, refreshCartItemImages]);
  const [checkoutForm, setCheckoutForm] = useState<CheckoutForm>(defaultCheckoutForm);
  const [selectedSavedCard, setSelectedSavedCard] = useState<SavedCard | null>(null);
  const [savedCardsLoading, setSavedCardsLoading] = useState(false);
  const [savedCardsAvailable, setSavedCardsAvailable] = useState(false);
  const handleSavedCardSelect = useCallback((card: SavedCard | null) => setSelectedSavedCard(card), []);

  const [promoCodeState, setPromoCodeState] = useState<'idle' | 'validating' | 'valid' | 'invalid'>('idle');
  const [promoCodeInfo, setPromoCodeInfo] = useState<{ code: string; type: 'PERCENT' | 'AMOUNT' | 'FREE_DELIVERY' | 'FREE_PRODUCT'; value: number; discount: number; description?: string | null; gift?: { id: string; name: string } | null } | null>(null);
  const [isCouponOpen, setIsCouponOpen] = useState(false);
  const [couponFeedback, setCouponFeedback] = useState<{ tone: 'success' | 'error'; title: string; message?: string } | null>(null);
  const couponFeedbackTimerRef = useRef<number | null>(null);
  const [loadingRestaurant, setLoadingRestaurant] = useState(!initialRestaurant);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [isPreConfirmOpen, setIsPreConfirmOpen] = useState(false);
  const [isHoursModalOpen, setIsHoursModalOpen] = useState(false);
  const [preConfirmCountdown, setPreConfirmCountdown] = useState(4);
  const preConfirmPhaseRef = useRef<'idle' | 'countdown' | 'committed'>('idle');
  const preConfirmTimerRef = useRef<number | null>(null);
  const preConfirmCommitTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (preConfirmTimerRef.current !== null) {
      window.clearInterval(preConfirmTimerRef.current);
      preConfirmTimerRef.current = null;
    }
    if (preConfirmCommitTimerRef.current !== null) {
      window.clearTimeout(preConfirmCommitTimerRef.current);
      preConfirmCommitTimerRef.current = null;
    }
  }, []);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [cardCheckoutDraft, setCardCheckoutDraftState] = useState<CardCheckoutDraft | null>(null);
  const [showCardSessionNotice, setShowCardSessionNotice] = useState(() => urlSearchParams?.cardNotice === 'unavailable');
  const cardSessionNoticeRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // El inicio siempre es la tienda. Los parámetros efímeros de retorno de
    // pago se consumen aquí y se retiran de la URL para que una recarga o la
    // reapertura de la PWA no vuelvan a abrir el checkout.
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has('cardNotice')) {
      url.searchParams.delete('cardNotice');
      changed = true;
    }
    if (url.searchParams.has('checkout')) {
      url.searchParams.delete('checkout');
      changed = true;
    }
    if (changed) window.history.replaceState(window.history.state, '', url.toString());
  }, []);
  useEffect(() => {
    if (!showCardSessionNotice) return;
    const dialog = cardSessionNoticeRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, [showCardSessionNotice]);
  const [closedProductPrompt, setClosedProductPrompt] = useState<PublicRestaurantDetail['categories'][number]['products'][number] | null>(null);
  const [scheduledDeliveryAt, setScheduledDeliveryAt] = useState<string | null>(null);
  const cardCheckoutRequestRef = useRef(0);
  const [openingCardPayment, startCardPaymentTransition] = useTransition();
  const [showInstructions, setShowInstructions] = useState(() =>
    Boolean(checkoutForm.storeNotes || checkoutForm.notes)
  );
  const [error, setError] = useState('');
  const [menuReloadKey, setMenuReloadKey] = useState(0);
  const [deliveryErrorModal, setDeliveryErrorModal] = useState('');
  const [locationNotice, setLocationNotice] = useState(false);
  const locationNoticeRef = useRef<HTMLDialogElement>(null);
  const [fulfillmentType, setFulfillmentType] = useState<'DELIVERY' | 'PICKUP'>(
    urlSearchParams?.fulfillment === 'PICKUP' ? 'PICKUP' : 'DELIVERY'
  );

  // Negocios configurados como "solo recoger en tienda": nunca se ofrece entrega.
  const isPickupOnly = restaurant?.pickupOnly === true;

  const handleFulfillmentChange = (type: 'DELIVERY' | 'PICKUP') => {
    if (isPickupOnly && type !== 'PICKUP') return;
    setFulfillmentType(type);
  };

  useEffect(() => {
    if (isPickupOnly) {
      setFulfillmentType('PICKUP');
    }
  }, [isPickupOnly]);

  useEffect(() => {
    if (urlSearchParams?.fulfillment === 'PICKUP') {
      setFulfillmentType('PICKUP');
    }
  }, [urlSearchParams]);

  useEffect(() => {
    if (urlSearchParams?.product && restaurant) {
      const productId = typeof urlSearchParams.product === 'string' ? urlSearchParams.product : urlSearchParams.product[0];
      for (const category of restaurant.categories) {
        const prod = category.products.find((p) => p.id === productId);
        if (prod) {
          setCustomizingProduct(prod);
          break;
        }
      }
    }
  }, [urlSearchParams, restaurant]);

  useEffect(() => {
    if (!urlSearchParams?.focusProduct || !restaurant) return;
    const productId = typeof urlSearchParams.focusProduct === 'string' ? urlSearchParams.focusProduct : urlSearchParams.focusProduct[0];
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
    const timer = setTimeout(() => {
      const el = document.getElementById(productId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Latido premium: doble pulso con glow accent que señala el producto
        // y se asienta solo (ver globals.css · product-focus-heartbeat).
        el.classList.add('product-focus-heartbeat');
        cleanupTimer = setTimeout(() => el.classList.remove('product-focus-heartbeat'), 1500);
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      if (cleanupTimer) clearTimeout(cleanupTimer);
    };
  }, [urlSearchParams, restaurant]);

  const [transientNotice, setTransientNotice] = useState<TransientNotice | null>(null);
  // Latido del banner de pedido activo al crear un pedido (scroll + animación).
  const [orderCreatedPulse, setOrderCreatedPulse] = useState(false);
  const [orderTrackingFocus, setOrderTrackingFocus] = useState(false);
  const orderTrackingFocusTimerRef = useRef<number | null>(null);
  const orderTrackingRetryTimersRef = useRef<number[]>([]);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const activeCategoryRef = useRef<string | null>(null);
  const categoryNavRef = useRef<HTMLDivElement | null>(null);
  const categorySearchRef = useRef<HTMLDivElement | null>(null);
  const categoryScrollTargetRef = useRef<string | null>(null);
  const categoryScrollIdleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isRatingModalOpen, setIsRatingModalOpen] = useState(false);
  const [celebrateLoyaltyOrder, setCelebrateLoyaltyOrder] = useState<string | null>(null);
  const [orderToRate, setOrderToRate] = useState<string | null>(null);
  const [ratingIsPickup, setRatingIsPickup] = useState(false);
  const [restaurantRating, setRestaurantRating] = useState(0);
  const [ratingComment, setRatingComment] = useState('');
  const [isSubmittingRating, setIsSubmittingRating] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [showMapForAddress, setShowMapForAddress] = useState<string | null>(null);
  const [isAddingNewAddress, setIsAddingNewAddress] = useState(false);
  const [savingCheckoutAddress, setSavingCheckoutAddress] = useState(false);
  const savingCheckoutAddressRef = useRef(false);
  const [checkoutAddressSaved, setCheckoutAddressSaved] = useState(false);
  const [newAddressStep, setNewAddressStep] = useState<'search' | 'details'>('search');
  const [addressSearchQuery, setAddressSearchQuery] = useState('');
  const [addressSuggestions, setAddressSuggestions] = useState<any[]>([]);
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [locatingAddress, setLocatingAddress] = useState(false);
  const checkoutRef = useRef<HTMLDivElement | null>(null);
  const checkoutLayerRef = useRef<HTMLDivElement | null>(null);
  const closeCheckout = useCallback(() => {
    cardCheckoutRequestRef.current += 1;
    const layer = checkoutLayerRef.current;
    if (layer?.contains(document.activeElement)) {
      if (cartButtonRef.current?.isConnected) cartButtonRef.current.focus({ preventScroll: true });
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
    setIsCheckoutOpen(false);
  }, []);
  const checkoutMapRef = useRef<any>(null);
  const checkoutMarkerRef = useRef<any>(null);
  const [checkoutMapUnavailable, setCheckoutMapUnavailable] = useState(false);
  const markerGeocodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markerGeocodeSeqRef = useRef(0);
  // Libera la instancia del mapa del checkout sin tocar el DOM (el div
  // #map-checkout lo gestiona Google Maps y React no debe desmontarlo).
  // Evita listeners duplicados (dragend) y fugas al mostrar/ocultar el mapa.
  const teardownCheckoutMap = useCallback(() => {
    if (markerGeocodeTimerRef.current) clearTimeout(markerGeocodeTimerRef.current);
    markerGeocodeTimerRef.current = null;
    markerGeocodeSeqRef.current += 1;
    try {
      const mapsEvent = (window as any)?.google?.maps?.event;
      if (mapsEvent) {
        if (checkoutMarkerRef.current) mapsEvent.clearInstanceListeners(checkoutMarkerRef.current);
        if (checkoutMapRef.current) mapsEvent.clearInstanceListeners(checkoutMapRef.current);
      }
      try {
        checkoutMarkerRef.current?.setMap(null);
      } catch {
        // noop: el marcador puede pertenecer ya a una instancia descartada.
      }
    } catch {
      // noop: sin API de Maps cargada no hay nada que limpiar.
    }
    checkoutMarkerRef.current = null;
    checkoutMapRef.current = null;
    const mapEl = document.getElementById('map-checkout');
    // Descarta el DOM que quedó bajo el div (no existe destroy() oficial en Maps; limpiar el contenedor evita stacked al re-mostrar).
    if (mapEl) mapEl.innerHTML = '';
  }, []);
  const categorySectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const transientNoticeTimeoutRef = useRef<number | null>(null);
  const recentNoticeKeysRef = useRef<string[]>([]);
  const lastActiveOrderStatusRef = useRef<string>('');
  const recentCreatedOrderRef = useRef<{ id: string; orderReference: string; paymentMethod?: string } | null>(null);
  const orderCreatedPulseTimerRef = useRef<number | null>(null);
  const loadActiveOrdersRef = useRef<() => void>(() => {});
  const creatingOrderRef = useRef(false);
  const clientOrderKeyRef = useRef('');
  const cartSignatureRef = useRef('');
  const socketRef = useRef<any>(null);

  // Clave de idempotencia: estable entre reintentos del MISMO contenido de compra
  // (red caída, timeout, doble toque, recarga) y solo cambia cuando cambia el
  // contenido real o cuando el intento anterior terminó con éxito.
  // Se deriva del body que realmente se envía, de modo que la firma y la
  // solicitud no pueden divergir, y en storage solo queda el hash (nunca el
  // contenido del carrito, la dirección ni datos de pago).
  // Ranura propia por restaurante: un checkout pendiente en curso no se pisa al
  // navegar a otro restaurante ni al usar "Volver a pedir".
  const checkoutScope = useMemo(
    () => ({ kind: 'checkout' as const, id: restaurant?.id || '' }),
    [restaurant?.id]
  );
  const ensureClientOrderKey = useCallback((body: Record<string, any>, context: { userId: string }) => {
    const resolved = resolveOrderIntentKey({
      body,
      userId: context.userId,
      scope: checkoutScope,
      current: clientOrderKeyRef.current
        ? { key: clientOrderKeyRef.current, signatureHash: cartSignatureRef.current }
        : null,
    });
    clientOrderKeyRef.current = resolved.key;
    cartSignatureRef.current = resolved.signatureHash;
    return resolved.key;
  }, [checkoutScope]);
  const resetClientOrderKey = useCallback(() => {
    clientOrderKeyRef.current = '';
    cartSignatureRef.current = '';
    completeOrderIntent(checkoutScope);
  }, [checkoutScope]);

  const [pickupReadyOrder, setPickupReadyOrder] = useState<CustomerOrderDetail | null>(null);
  const pickupReadyDialogRef = useRef<HTMLDivElement>(null);
  const pickupReadyOpen = pickupReadyOrder !== null;
  useEffect(() => {
    if (!pickupReadyOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPickupReadyOrder(null);
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = pickupReadyDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])',
      )).filter(el => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    pickupReadyDialogRef.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [pickupReadyOpen]);
  const [scheduleProposalOrder, setScheduleProposalOrder] = useState<CustomerOrderDetail | null>(null);
  const [previewProduct, setPreviewProduct] = useState<(PublicRestaurantDetail['categories'][number]['products'][number] & { images: string[] }) | null>(null);
  const previewDialogRef = useRef<HTMLDialogElement>(null);
  const previewSuspendedRef = useRef(false);
  const [previewIndex, setPreviewIndex] = useState(0);

  // Product options / customization modal state
  const [customizingProduct, setCustomizingProduct] = useState<PublicRestaurantDetail['categories'][number]['products'][number] | null>(null);
  const [customizingGift, setCustomizingGift] = useState<{ cardId: string; productId: string; userId: string; source: string; quoteVersion: number } | null>(null);
  const [giftSelection, setGiftSelection] = useState<{ cardId: string; productId: string; userId: string; options: { id: string; groupId: string; groupName: string; name: string; price: number }[]; instructions: string } | null>(null);
  const [carouselIndexMap, setCarouselIndexMap] = useState<Record<string, number>>({});
  const [selectedOptionsForProduct, setSelectedOptionsForProduct] = useState<Record<string, any[]>>({});
  const [customizingQuantity, setCustomizingQuantity] = useState(1);
  const [customizingWeight, setCustomizingWeight] = useState(0);
  const [weightInput, setWeightInput] = useState('');
  const [weightUnit, setWeightUnit] = useState<'g' | 'kg'>('g');
  const [customizingInstructions, setCustomizingInstructions] = useState('');
  const [weightLimitWarning, setWeightLimitWarning] = useState(false);
  const [weightLimitPendingValue, setWeightLimitPendingValue] = useState(0);

  const [previewLightboxOpen, setPreviewLightboxOpen] = useState(false);
  const [customizingLightboxOpen, setCustomizingLightboxOpen] = useState(false);

  // Reset synchronously during rendering so a new account never paints the old form.
  const checkoutOwner = token && sessionUser?.id ? sessionUser.id : null;
  const [formOwner, setFormOwner] = useState<string | null>(null);
  const checkoutGeneration = useRef(0);
  if (formOwner !== checkoutOwner) {
    checkoutGeneration.current += 1;
    setFormOwner(checkoutOwner);
    setCheckoutForm(defaultCheckoutForm);
    setAddresses([]);
    setSelectedAddressId(null);
    setAddressSearchQuery('');
    setPromoCodeState('idle');
    setPromoCodeInfo(null);
    setIsCheckoutOpen(false);
    markerGeocodeSeqRef.current += 1;
  }

  useEffect(() => {
    clearLegacyCheckoutProfile(window.localStorage);
    if (checkoutOwner) {
      const saved = readCheckoutProfile(window.localStorage, checkoutOwner);
      setCheckoutForm(current => ({ ...current, ...saved }));
    }
  }, [checkoutOwner]);

  // Ubicación real del comensal para calcular la distancia de entrega. Antes
  // solo se leía localStorage.userLocation (que esta app nunca escribía) y se
  // caía al Zócalo por defecto del formulario, mostrando distancias falsas.
  const [customerLocation, setCustomerLocation] = useState<CustomerLocation | null>(null);
  useEffect(() => {
    let cancelled = false;
    const storage = window.localStorage;
    const stored = readCustomerLocation(storage);
    if (stored) setCustomerLocation(stored);

    function applyPosition(position: GeolocationPosition) {
      if (cancelled) return;
      const coords = customerLocationFromCoordinates(position.coords.latitude, position.coords.longitude);
      if (!coords) return;
      const accuracy = position.coords.accuracy;
      const next: CustomerLocation = {
        ...coords,
        ...(Number.isFinite(accuracy) ? { accuracy } : {}),
        address: stored?.address || 'Ubicación actual',
        ts: Date.now(),
      };
      writeCustomerLocation(storage, next);
      setCustomerLocation(next);
    }

    async function resolveLocation() {
      if (isNativePlatform()) {
        try {
          const position = await nativeGetCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
          if (position) {
            applyPosition(position);
            return;
          }
        } catch { /* Respaldo con el navegador. */ }
      }
      if (typeof navigator === 'undefined' || !navigator.geolocation) return;

      // Si ya hay una ubicación guardada, solo se refresca cuando el permiso
      // ya fue concedido (no volver a pedirlo en cada carga).
      if (typeof navigator.permissions?.query === 'function') {
        try {
          const permission = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
          if (permission.state === 'denied') return;
          if (permission.state === 'prompt' && stored) return;
        } catch { /* iOS Safari no soporta permissions.query. */ }
      }

      await new Promise<void>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            applyPosition(position);
            resolve();
          },
          () => resolve(),
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
        );
      });
    }

    void resolveLocation();
    return () => { cancelled = true; };
  }, []);

  const openProductPreview = useCallback((product: CustomerProduct) => {
    const imgs = product.images?.length ? product.images : product.image ? [product.image] : [];
    setPreviewProduct({ ...product, images: imgs });
    setPreviewIndex(0);
    setPreviewLightboxOpen(false);
  }, []);

  useEffect(() => {
    const dialog = previewDialogRef.current;
    if (previewProduct && !customizingProduct && dialog && !dialog.open) dialog.showModal();
  }, [previewProduct, customizingProduct]);

  const currentPreviewProduct = previewProduct
    ? restaurant?.categories.flatMap(category => category.products).find(product => product.id === previewProduct.id) ?? null
    : null;

  const handlePullToRefresh = useCallback(() => {
    setIsRefreshing(true);
    // Fuerza el chequeo de una versión nueva de la PWA además del refresco de datos.
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          void reg?.update().catch(() => {});
        })
        .catch(() => {});
    }
    // Recarga completa: garantiza el menú más reciente y la última versión de la PWA.
    window.setTimeout(() => {
      window.location.reload();
    }, 350);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('ontouchstart' in window)) return;

    let startY = -1;
    let startX = -1;
    let amount = 0;
    let tracking = false;
    let reloading = false;
    let axis: 'pending' | 'vertical' | 'horizontal' = 'pending';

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
      for (let node = target; node && node !== document.body; node = node.parentElement) {
        const style = window.getComputedStyle(node);
        const hasOverflow = node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
        if (hasOverflow && /(auto|scroll|overlay)/.test(`${style.overflowY} ${style.overflowX}`)) return;
      }
      startY = e.touches[0]?.clientY ?? -1;
      startX = e.touches[0]?.clientX ?? -1;
      amount = 0;
      axis = 'pending';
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
        handlePullToRefresh();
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

  const deliveryPreset = useMemo(
    () => getDeliveryPreset(sessionUser?.region || restaurant?.region),
    [restaurant?.region, sessionUser?.region]
  );

  useEffect(() => {
    // Un refresh silencioso de acceso (requestJson) renueva el token en
    // localStorage pero no el estado React; suscribirse al evento lo mantiene
    // al día para el chat y las llamadas API que usan el estado.
    const onTokenRefreshed = (event: Event) => {
      const nextToken = (event as CustomEvent<string>).detail;
      if (nextToken) setToken(nextToken);
      // Otra pestaña pudo iniciar sesión con una cuenta distinta: el carrito
      // debe seguir al usuario guardado, no al estado React anterior.
      const storedUser = readStoredSession(storageKey).user;
      if (storedUser) setSessionUser(storedUser);
    };
    window.addEventListener('sadel:token-refreshed', onTokenRefreshed);

    try {
      const savedSession = readStoredSession(storageKey);

      if (typeof window !== 'undefined' && window.localStorage) {
        if (document.documentElement.classList.contains('dark')) {
          document.documentElement.classList.add('dark');
          document.documentElement.classList.add('pure-dark');
        }
      }

      // `readStoredSession` already rejects cross-origin values (e.g. //evil.com);
      // keep an explicit guard as defence in depth before using it with the JWT.
      if (savedSession.apiBase && /^\/(?!\/)/.test(savedSession.apiBase) && !savedSession.apiBase.includes('..')) {
        setApiBase(savedSession.apiBase);
      }

      if (savedSession.token) {
        setToken(savedSession.token);
      }

      if (savedSession.user) {
        setSessionUser(savedSession.user);
      }

      if (typeof window !== 'undefined' && window.localStorage) {
        const savedPersistentNotice = window.localStorage.getItem(persistentNoticeStorageKey);

        if (savedPersistentNotice) {
          try {
            const parsed = JSON.parse(savedPersistentNotice) as TransientNotice;
            if (parsed.id === 'account-suspended' || parsed.id === 'account-suspended-v2') {
              window.localStorage.removeItem(persistentNoticeStorageKey);
            } else {
              setTransientNotice(parsed);
            }
          } catch {
            window.localStorage.removeItem(persistentNoticeStorageKey);
          }
        }
      }

      if (savedSession.token && savedSession.user) {
        const apiBaseUrl = savedSession.apiBase || '/api';
        const initialSessionId = window.localStorage.getItem(`${storageKey}.sessionId`);
        const isInitialSession = () => {
          const current = readStoredSession(storageKey);
          return current.user?.id === savedSession.user?.id && Boolean(current.token) &&
            (initialSessionId
              ? window.localStorage.getItem(`${storageKey}.sessionId`) === initialSessionId
              : current.token === savedSession.token);
        };
        requestJson<{ success: true; data: { status: string } }>({
          apiBase: apiBaseUrl,
          path: '/auth/perfil',
          token: savedSession.token,
        }).then((res) => {
          if (!isInitialSession()) return;
          if (res.success && res.data.status !== 'ACTIVE') {
            showTransientNotice({
              key: 'account-suspended-v2',
              title: 'Cuenta suspendida',
              description: 'Tu cuenta ha sido suspendida por incumplimiento de términos y condiciones.',
              tone: 'danger',
              requiresAcknowledgement: true,
              dismissible: false,
            });
          }
        }).catch((err) => {
          if (!isInitialSession()) return;
          // Solo ante sesión irrecuperable; un 403 de permisos/negocio o un
          // fallo transitorio conserva la sesión.
          if (isSessionInvalidError(err)) {
            clearStoredSession(storageKey);
            setToken('');
            setSessionUser(null);
            setShowAuthModal(true);
          }
        });
      }

      setIsAuthReady(true);
    } catch (e) {
      console.error('Error during restaurant customer session initialization:', e);
      setIsAuthReady(true);
    }

    return () => {
      window.removeEventListener('sadel:token-refreshed', onTokenRefreshed);
    };
  }, []);

  // Cualquier 401 del API cierra la sesión globalmente (usuario eliminado, token inválido, etc.)
  useEffect(() => {
    setGlobalSessionExpiredHandler(() => {
      void revokeCustomerPush().catch(() => {});
      clearStoredSession(storageKey);
      setToken('');
      setSessionUser(null);
      window.dispatchEvent(new Event('sadel:session-changed'));
      setShowAuthModal(true);
    });
    return () => setGlobalSessionExpiredHandler(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setCheckoutForm((current) => applyDeliveryPreset(current, deliveryPreset));
  }, [deliveryPreset]);

  // No activar el carrito ni cambiar de dueño hasta revisar v2: cambiar de
  // dueño marca ambos espacios y haría imposible recuperar la copia anterior.
  useEffect(() => {
    if (!isAuthReady || cartExternalSessionChanged) return;
    let cancelled = false;
    const session: RecoverySession = { token, userId: token ? sessionUser?.id ?? null : null };
    const current = () => {
      if (cancelled || cartExternalSessionChangedRef.current) return false;
      const saved = readStoredSession(storageKey);
      return (saved.token || '') === session.token && (!session.token || saved.user?.id === session.userId);
    };
    setCartReadyKey(null);
    setCartOwnerConflict(null);
    setCartRecoveryPrompt(null);
    cartRecoveryOwnersRef.current = [];
    void (async () => {
      try {
        const inspection = await inspectCartRecovery(recoveryStore, session, current);
        if (!current() || inspection.status === 'cancelled') return;
        if (inspection.status === 'error') {
          setCartRecoveryPrompt({ mode: 'error', message: inspection.message });
          return;
        }
        if (inspection.unsafe || inspection.owners.length) {
          cartRecoveryOwnersRef.current = inspection.owners;
          setCartRecoveryPrompt({ mode: inspection.unsafe ? 'unsafe' : 'recover' });
          return;
        }
        const result = await finishCartRecovery(recoveryStore, session, [], false, current);
        if (!current() || result.status === 'cancelled') return;
      if (result.status === 'conflict') {
        setCartOwnerConflict({ current: result.current, target: result.target, owner: result.owner });
      } else if (result.status === 'error') {
          setCartRecoveryPrompt({ mode: 'error', message: result.message });
      } else {
          setCartReadyKey(cartFlowKey);
      }
      } catch (error) {
        if (current()) setCartRecoveryPrompt({ mode: 'error', message: error instanceof Error ? error.message : 'No se pudo comprobar el carrito.' });
      }
    })();
    return () => { cancelled = true; };
  }, [isAuthReady, token, sessionUser?.id, recoveryStore, cartFlowKey, cartRecoveryRetry, cartExternalSessionChanged]);

  const completeCartRecovery = useCallback(async (recover: boolean) => {
    if (cartRecoveryBusyRef.current) return;
    const session: RecoverySession = { token, userId: token ? sessionUser?.id ?? null : null };
    const current = () => {
      if (cartExternalSessionChangedRef.current) return false;
      const saved = readStoredSession(storageKey);
      return (saved.token || '') === session.token && (!session.token || saved.user?.id === session.userId);
    };
    cartRecoveryBusyRef.current = true;
    setCartRecoveryBusy(true);
    try {
      const result = await finishCartRecovery(recoveryStore, session, cartRecoveryOwnersRef.current, recover, current);
      if (!current() || result.status === 'cancelled') return;
      if (result.status === 'error') {
        setCartRecoveryPrompt({ mode: 'error', message: result.message });
      } else if (result.status === 'conflict') {
        setCartRecoveryPrompt(null);
        setCartOwnerConflict({ current: result.current, target: result.target, owner: result.owner });
      } else {
        setCartRecoveryPrompt(null);
        setCartReadyKey(cartFlowKey);
      }
    } catch (error) {
      if (current()) setCartRecoveryPrompt({ mode: 'error', message: error instanceof Error ? error.message : 'No se pudo recuperar el carrito.' });
    } finally {
      cartRecoveryBusyRef.current = false;
      setCartRecoveryBusy(false);
    }
  }, [token, sessionUser?.id, recoveryStore, cartFlowKey]);

  const resolveCartOwnerConflict = useCallback(async (choice: 'current' | 'target') => {
    if (!cartOwnerConflict || cartExternalSessionChangedRef.current) return;
    const session = readStoredSession(storageKey);
    const currentOwner = cartOwnerForUser(session.token ? session.user?.id : null);
    if (currentOwner !== cartOwnerConflict.owner) {
      setCartOwnerConflict(null);
      return;
    }
    const result = await switchCartOwner(cartOwnerConflict.owner, choice, cartOwnerConflict);
    const after = readStoredSession(storageKey);
    if (cartExternalSessionChangedRef.current || after.token !== session.token || after.user?.id !== session.user?.id) return;
    if (result.status === 'error') {
      setToastType('error');
      setToastMsg(result.message);
      return;
    }
    setCartOwnerConflict(result.status === 'conflict'
      ? { current: result.current, target: result.target, owner: result.owner }
      : null);
    if (result.status !== 'conflict') setCartReadyKey(cartFlowKey);
  }, [cartOwnerConflict, switchCartOwner, cartFlowKey]);

  useEffect(() => {
    return () => {
      if (transientNoticeTimeoutRef.current) {
        window.clearTimeout(transientNoticeTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadRestaurant() {
      setError('');

      try {
        const payload = await requestJson<{ success: true; data: PublicRestaurantDetail }>({
          apiBase,
          path: `/menu${getUserLocationQuery()}`,
          token: token || undefined,
          fallbackMessage: 'No se pudo cargar el menu del restaurante.',
          timeoutMs: 10_000,
          // Tolera reinicios breves del backend (502/503) sin mostrar un error
          // falso mientras Railway/Amplify terminan de actualizar el servicio.
          retry: { attempts: 3, backoffMs: 800 },
        });

        if (!cancelled) {
          const absoluteMediaUrl = (value: string | null | undefined) =>
            value?.startsWith('/public/menu/products/')
              ? `${apiBase}${value}`
              : value;
          setRawRestaurant({
            ...payload.data,
            categories: payload.data.categories.map(category => ({
              ...category,
              products: category.products.map(product => ({
                ...product,
                image: absoluteMediaUrl(product.image),
                images: product.images?.map(image => absoluteMediaUrl(image) || image),
              })),
            })),
          });
        }
      } catch (requestError) {
        if (!cancelled) {
          setRawRestaurant(null);
          setError(requestError instanceof Error ? requestError.message : 'No se pudo cargar el restaurante.');
        }
      } finally {
        if (!cancelled) {
          setLoadingRestaurant(false);
          // La pantalla de carga espera a que el menú esté listo (o a que falle,
          // para mostrar el estado de error existente con su reintento).
          window.dispatchEvent(new Event('wingslab:app-ready'));
        }
      }
    }

    void loadRestaurant();

    return () => {
      cancelled = true;
    };
  }, [apiBase, urlParams.restaurantId, menuReloadKey, token]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    void fetchCardPaymentConfig(apiBase, controller.signal).then(config => {
      if (!cancelled) setCardPaymentsEnabled(config.cardPaymentsEnabled);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiBase]);

  useEffect(() => {
    let cancelled = false;
    const refreshStatus = async () => {
      try {
        const response = await fetch(`${apiBase}/menu`, { cache: 'no-store' });
        if (!response.ok) return;
        const result = await response.json();
        if (!cancelled && typeof result?.data?.isOpen === 'boolean') {
          setRawRestaurant(current => current ? { ...current, isOpen: result.data.isOpen } : current);
        }
      } catch { /* Keep the last successfully loaded restaurant state. */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshStatus(); };
    const timer = window.setInterval(refreshStatus, 60000);
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [apiBase]);

  useEffect(() => {
    if (!token || sessionUser?.role !== 'CUSTOMER') {
      setActiveOrderListItems([]);
      setActiveOrderDetailsMap({});
      loadActiveOrdersRef.current = () => {};
      return;
    }

    let cancelled = false;

    let loadRevision = 0;
    async function loadActiveOrders() {
      const revision = ++loadRevision;
      try {
        const ordersPayload = await requestJson<PaginatedOrdersResponse>({
          apiBase,
          path: '/me/pedidos?page=1&limit=12',
          token,
          fallbackMessage: 'No se pudo cargar el pedido activo.',
        });
        if (cancelled || revision !== loadRevision) return;

        // Las cancelaciones dejan de ser pedidos activos. Revisar también el
        // historial reciente permite recuperar avisos perdidos al reconectar.
        const unacknowledgedCancellation = ordersPayload.data.items.find((order) => {
          if (normalizeOrderStatusValue(order.status) !== 'CANCELLED' || order.cancelledBy !== 'RESTAURANT') return false;
          try { return localStorage.getItem(`sadel_cancel_ack_${order.id}`) !== 'true'; } catch { return true; }
        });
        if (unacknowledgedCancellation) {
          try {
            const detail = await requestJson<{ success: true; data: CustomerOrderDetail }>({
              apiBase, path: `/me/pedidos/${unacknowledgedCancellation.id}`, token,
            });
            if (cancelled || revision !== loadRevision) return;
            let acknowledged = false;
            try { acknowledged = localStorage.getItem(`sadel_cancel_ack_${unacknowledgedCancellation.id}`) === 'true'; } catch { /* noop */ }
            if (!acknowledged && detail.data?.cancelledBy === 'RESTAURANT' && normalizeOrderStatusValue(detail.data.status) === 'CANCELLED') {
              setCancelledOrderNotice(current => current ?? detail.data);
            }
          } catch { /* Se reintentará en la siguiente sincronización. */ }
        }

        const recentCreatedOrder = recentCreatedOrderRef.current;
        if (recentCreatedOrder) {
          const recentOrder = ordersPayload.data.items.find((order) => order.id === recentCreatedOrder.id);
          const normalizedRecentStatus = recentOrder ? normalizeOrderStatusValue(recentOrder.status) : '';

          if (normalizedRecentStatus === 'REJECTED') {
            showTransientNotice({
              key: `restaurant-recent-order-rejected:${recentCreatedOrder.id}`,
              title: 'Pedido rechazado',
              description: 'El restaurante no pudo aceptar tu pedido.',
              tone: 'danger',
              requiresAcknowledgement: true,
              orderId: recentCreatedOrder.id,
              paymentMethod: recentCreatedOrder.paymentMethod,
              orderReference: recentCreatedOrder.orderReference,
            });
            recentCreatedOrderRef.current = null;
          }

          if (normalizedRecentStatus === 'CANCELLED') {
            // Si la canceló el restaurante con motivo, se muestra el modal PERSISTENTE
            // con el motivo (no el aviso genérico).
            if (recentOrder?.cancelledBy !== 'RESTAURANT') {
              showTransientNotice({
                key: `restaurant-recent-order-cancelled:${recentCreatedOrder.id}`,
                title: 'Pedido cancelado',
                description: `Tu pedido ${recentCreatedOrder.orderReference} fue cancelado.`,
                tone: 'danger',
              });
            }
            recentCreatedOrderRef.current = null;
          }
        }

        // El modal de calificación persiste hasta que el usuario califique o salte.
        const unratedOrder = ordersPayload.data.items.find(
          (order) =>
            !order.review &&
            !localStorage.getItem(`sadel_dismissed_rating_${order.id}`) &&
            (normalizeOrderStatusValue(order.status) === 'DELIVERED' ||
             normalizeOrderStatusValue(order.status) === 'COMPLETED')
        );
        if (unratedOrder) {
          setOrderToRate(unratedOrder.id);
          setRatingIsPickup(normalizeOrderStatusValue(unratedOrder.status) === 'COMPLETED');
          setIsRatingModalOpen(true);
        }

        const activeItems = ordersPayload.data.items.filter((order) => isActiveOrderStatus(order.status));

        if (activeItems.length === 0) {
          if (!cancelled) {
            setActiveOrderListItems([]);
            setActiveOrderDetailsMap({});
          }
          return;
        }

        const promises = activeItems.map(async (item) => {
          try {
            const res = await requestJson<{ success: true; data: CustomerOrderDetail }>({
              apiBase,
              path: `/me/pedidos/${item.id}`,
              token,
              fallbackMessage: `No se pudo cargar el seguimiento del pedido ${item.orderReference}`,
            });
            return res.data;
          } catch (err) {
            console.error(`Failed to load order detail for ${item.id}`, err);
            return null;
          }
        });

        const results = await Promise.all(promises);

        if (!cancelled && revision === loadRevision) {
          setActiveOrderListItems(activeItems);
          const nextMap: Record<string, CustomerOrderDetail> = {};
          results.forEach((detail) => {
            if (detail) {
              nextMap[detail.id] = detail;
            }
          });
          setActiveOrderDetailsMap(nextMap);

          // Respaldo al socket: si hay una propuesta de horario pendiente que el
          // cliente aún no acepta/rechaza, abrir el modal desde aquí también
          // (igual que la home). Sin esto, si el evento socket se perdió o el
          // cliente entró al menú DESPUÉS de la propuesta, nunca aparecía.
          const pendingProposal = results.find(
            (detail) =>
              detail &&
              detail.status === 'CONFIRMED' &&
              detail.scheduledDeliveryAt &&
              !detail.scheduledDeliveryCustomerAcceptedAt
          );
          if (pendingProposal) {
            setScheduleProposalOrder((prev) => prev ?? pendingProposal);
          }
        }
      } catch {
        // Keep the last known state during transient failures; polling will retry.
      }
    }

    void loadActiveOrders();

    const handleUpdate = () => {
      void loadActiveOrders();
    };
    window.addEventListener('order-updated', handleUpdate);
    loadActiveOrdersRef.current = loadActiveOrders;

    return () => {
      cancelled = true;
      window.removeEventListener('order-updated', handleUpdate);
    };
  }, [apiBase, sessionUser?.role, token]);

  // Tras un pago con tarjeta, el modal de resultado devuelve al inicio y pide
  // enfocar la tarjeta de seguimiento del pedido activo.
  useEffect(() => {
    const focusActiveOrder = () => {
      setMenuTab('home');
      setProductSearchQuery('');
      setCarouselIndex(0);
      loadActiveOrdersRef.current();
      orderTrackingRetryTimersRef.current.forEach(id => window.clearTimeout(id));
      orderTrackingRetryTimersRef.current = [
        window.setTimeout(() => loadActiveOrdersRef.current(), 1200),
        window.setTimeout(() => loadActiveOrdersRef.current(), 3200),
      ];
      setOrderTrackingFocus(true);
      if (orderTrackingFocusTimerRef.current) window.clearTimeout(orderTrackingFocusTimerRef.current);
      orderTrackingFocusTimerRef.current = window.setTimeout(() => {
        setOrderTrackingFocus(false);
        orderTrackingFocusTimerRef.current = null;
      }, 9000);
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
      });
    };
    window.addEventListener('wl:focus-active-order', focusActiveOrder);
    try {
      if (window.sessionStorage.getItem('wl:focus-active-order') === '1') {
        window.sessionStorage.removeItem('wl:focus-active-order');
        window.setTimeout(focusActiveOrder, 250);
      }
    } catch { /* sessionStorage no disponible */ }
    return () => {
      window.removeEventListener('wl:focus-active-order', focusActiveOrder);
      if (orderTrackingFocusTimerRef.current) window.clearTimeout(orderTrackingFocusTimerRef.current);
      orderTrackingRetryTimersRef.current.forEach(id => window.clearTimeout(id));
    };
  }, []);

  useForegroundPolling(() => {
    // Sincronización de respaldo siempre activa cuando hay pedidos en curso:
    // el socket puede reportar "conectado" y aun así perder eventos (iOS suspende
    // la PWA en segundo plano, red inestable). El polling garantiza que el estado
    // real del pedido siempre se refleje, sin importar si el socket funcionó.
    if (token && sessionUser?.role === 'CUSTOMER') {
      loadActiveOrdersRef.current();
    }
  }, 20_000);

  useEffect(() => {
    if (!token || !sessionUser || sessionUser.role !== 'CUSTOMER') {
      return;
    }

    const getSocketToken = () => readStoredSession(storageKey).token || '';
    // Si el access token ya venció, esperar a que requestJson lo renueve y
    // publique sadel:token-refreshed; este efecto se re-ejecuta con el nuevo
    // token y evita un rechazo UNAUTHORIZED inicial del socket.
    const socketSession = readStoredSession(storageKey);
    if (socketSession.tokenExpiresAt !== null && Date.now() + 120_000 >= socketSession.tokenExpiresAt) {
      return;
    }
    const socket = io(getWingslabSocketUrl(), {
      path: '/socket.io',
      // Polling permite conectarse incluso si el proxy local bloquea el upgrade WS.
      transports: ['polling', 'websocket'],
      autoConnect: true,
      reconnection: true,
      auth: { token: getSocketToken() },
    });
    socketRef.current = socket;

    const handleReconnectAttempt = () => {
      socket.auth = { token: getSocketToken() };
    };
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    const stopRecovery = installSocketRecovery({ apiBase, storageKey, socket, isActive: () => socketRef.current === socket, onLoggedOut: () => forceSessionExpired() });

    socket.on('connect', () => {
      socket.emit('join-room', sessionUser.id, 'CUSTOMER');
      loadActiveOrdersRef.current();
    });

    socket.on('connect_error', (err) => {
      // Token rechazado: intentar renovar y reconectar antes de sentenciar la
      // sesión. Solo un refresh definitivamente inválido cierra sesión; un
      // fallo transitorio deja el polling de respaldo sin formar bucles.
      if (String((err as Error)?.message || '').includes('UNAUTHORIZED')) return;
      // Fallo de conexión: el polling de respaldo recarga pedidos mientras
      // socket.io reintenta por su cuenta.
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[Socket] connect_error:', err?.message || err);
      }
    });

    const liveEvents = [
      'order:accepted',
      'order:rejected',
      'order:cancelled',
      'order:preparing',
      'order:ready',
      'order:driver-assigned',
      'order:driver-accepted',
      'order:driver-rejected',
      'order:picked-up',
      'order:in-transit',
      'order:eta-updated',
      'order:driver-arrived',
      'order:driver_arrived',
      'order:delivered',
      'order:completed',
      'order:pin-reset',
      'order_chat:message_received',
      'order:driver-location',
      'order:schedule-proposal',
      'order:schedule-accepted',
      'order:schedule-rejected',
      'order:no-drivers-available',
      'order:delay',
    ];

    for (const eventName of liveEvents) {
      socket.on(eventName, (payload: any) => {
        if (process.env.NODE_ENV !== 'production') {
          console.log(`[Socket.io] [Restaurante] Evento recibido: "${eventName}"`, payload);
        }
        if (eventName === 'order:delivered' || eventName === 'order:completed' || eventName === 'order:picked-up' || eventName === 'order:cancelled' || eventName === 'order:rejected') {
          setLoyaltyRevision(value => value + 1);
        }

        if (eventName === 'order:driver-location') {
          if (trackingOrderIdRef.current === payload.orderId && Number.isFinite(payload.latitude) && Number.isFinite(payload.longitude) && Math.abs(payload.latitude) <= 90 && Math.abs(payload.longitude) <= 180) {
            const updatedAt = payload.locationUpdatedAt || payload.updatedAt;
            const incomingTime = Date.parse(updatedAt || '');
            if (!Number.isFinite(incomingTime)) return;
            setDriverLocation(previous => previous && previous.orderId === payload.orderId && Date.parse(previous.updatedAt || '') >= incomingTime ? previous : { orderId: payload.orderId, lat: payload.latitude, lng: payload.longitude, updatedAt });
          }
        }
        
        if (eventName === 'order:rejected') {
          const matchingOrder = activeOrderListItems.find((o) => o.id === payload.orderId)
            || (recentCreatedOrderRef.current?.id === payload.orderId ? recentCreatedOrderRef.current : null);
          const paymentMethod = matchingOrder?.paymentMethod;
          const orderReference = matchingOrder?.orderReference || recentCreatedOrderRef.current?.orderReference;

          const description = 'El restaurante no pudo aceptar tu pedido.';

          setTransientNotice({
            id: `socket-rejected:${payload.orderId}`,
            title: 'Pedido rechazado',
            description,
            tone: 'danger',
            requiresAcknowledgement: true,
            orderId: payload.orderId,
            paymentMethod,
            orderReference,
          });
          
          if (typeof window !== 'undefined') {
            window.localStorage.setItem(
              persistentNoticeStorageKey,
              JSON.stringify({
                id: `socket-rejected:${payload.orderId}`,
                title: 'Pedido rechazado',
                description,
                tone: 'danger',
                requiresAcknowledgement: true,
                orderId: payload.orderId,
                paymentMethod,
                orderReference,
              })
            );
          }
        }

        if (eventName === 'order:delivered' && payload.orderId) {
          if (localStorage.getItem(`sadel_dismissed_rating_${payload.orderId}`)) return;
          setOrderToRate(payload.orderId);
          setRatingIsPickup(false);
          setIsRatingModalOpen(true);
        }

        if (eventName === 'order:picked-up' && payload.orderId) {
          const existing = activeOrderDetailsMapRef.current[payload.orderId];
          const isPickup = existing?.fulfillmentType === 'PICKUP';
          if (isPickup) {
            if (localStorage.getItem(`sadel_dismissed_rating_${payload.orderId}`)) return;
            setOrderToRate(payload.orderId);
            setRatingIsPickup(true);
            setIsRatingModalOpen(true);
          }
        }

        if (eventName === 'order:completed' && payload.orderId) {
          if (localStorage.getItem(`sadel_dismissed_rating_${payload.orderId}`)) return;
          setOrderToRate(payload.orderId);
          setRatingIsPickup(true);
          setIsRatingModalOpen(true);
        }

        if (eventName === 'order:pin-reset' && payload.orderId) {
          requestJson<{ success: true; data: CustomerOrderDetail }>({
            apiBase,
            path: `/me/pedidos/${payload.orderId}`,
            token,
          }).then((detailRes) => {
            if (detailRes.success) {
              setPickupReadyOrder((prev: any) =>
                prev?.id === payload.orderId ? detailRes.data : prev
              );
              setActiveOrderDetailsMap((prev) => ({
                ...prev,
                [payload.orderId!]: detailRes.data,
              }));
            }
          }).catch(() => {});
        }

        if (['order:driver-arrived', 'order:driver_arrived'].includes(eventName) && payload.orderId) {
          // El modal de llegada lo gestiona el listener global (DriverArrivalModal).
          // Aquí solo se persiste la referencia para que el modal global lo restaure
          // sin importar la ruta en la que navegue el comensal.
          try {
            localStorage.setItem('sadel_persistent_modal', JSON.stringify({ type: 'driver_arrived', orderId: payload.orderId }));
          } catch (e) {}
        }

        if (eventName === 'order:accepted' && payload.orderId) {
          // El restaurante confirmó el pedido mientras el comensal navega el
          // menú: avisar aquí mismo, porque esta vista no entra al centro de
          // notificaciones del inicio.
          try {
            if (window.localStorage.getItem('customerAlertSoundEnabled') !== 'false') {
              void playLlegue();
            }
            if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
          } catch (e) {}
          const matchingOrder = activeOrderListItems.find((o) => o.id === payload.orderId)
            || (recentCreatedOrderRef.current?.id === payload.orderId ? recentCreatedOrderRef.current : null);
          const acceptedNotice = buildOrderAcceptedNotice(payload.orderId, matchingOrder?.orderReference);
          setTransientNotice({
            id: acceptedNotice.key,
            title: acceptedNotice.title,
            description: payload.status === 'PREPARING' ? 'El restaurante aceptó tu pedido y ya lo está preparando.' : acceptedNotice.description,
            tone: acceptedNotice.tone,
            orderId: acceptedNotice.orderId,
            orderReference: acceptedNotice.orderReference,
          });
        }

        if (eventName === 'order:ready' && payload.orderId) {
          try {
            if (window.localStorage.getItem('customerAlertSoundEnabled') !== 'false') {
              void playLlegue();
            }
            if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
          } catch (e) {}
          requestJson<{ success: true; data: CustomerOrderDetail }>({
            apiBase,
            path: `/me/pedidos/${payload.orderId}`,
            token,
            fallbackMessage: 'No se pudo cargar el detalle del pedido.',
          }).then((res) => {
            if (res.success && res.data.fulfillmentType === 'PICKUP') {
              setPickupReadyOrder(res.data);
            }
          }).catch(() => {
            // La notificación del pedido listo se envía independientemente del detalle.
          });
        }

        if (eventName === 'order:schedule-proposal' && payload.orderId) {
          try {
            if (window.localStorage.getItem('customerAlertSoundEnabled') !== 'false') {
              void playLlegue();
            }
            if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
          } catch (e) {}
          requestJson<{ success: true; data: CustomerOrderDetail }>({
            apiBase,
            path: `/me/pedidos/${payload.orderId}`,
            token,
          }).then((detailRes) => {
            if (detailRes.success) {
              setScheduleProposalOrder(detailRes.data);
            }
          }).catch(() => {});
        }

        if (eventName === 'order:schedule-accepted') {
          setScheduleProposalOrder(null);
          showTransientNotice({
            key: `schedule-accepted:${payload.orderId}`,
            title: 'Fecha confirmada',
            description: 'La fecha de entrega ha sido confirmada exitosamente.',
            tone: 'success',
          });
        }

        if (eventName === 'order:schedule-rejected') {
          setScheduleProposalOrder(null);
        }

        if (
          ['order:ready', 'order:delivered', 'order:in-transit', 'order:eta-updated'].includes(eventName)
        ) {
          try {
            if (window.localStorage.getItem('customerAlertSoundEnabled') !== 'false') {
              void playLlegue();
            }
          } catch (e) {}
        }

        if (
          ['order:rejected', 'order:cancelled'].includes(eventName)
        ) {
          try {
            if (window.localStorage.getItem('customerAlertSoundEnabled') !== 'false') {
              void playAlert();
            }
          } catch (e) {}
        }

        if (eventName === 'order_chat:message_received') {
          if (window.localStorage.getItem('customerAlertSoundEnabled') !== 'false') {
            void playChat();
          }

          if (payload.orderId === selectedOrderIdRef.current) {
            setChatMessages((prev) => {
              if (prev.some((msg) => msg.id === payload.id)) return prev;
              return [...prev, payload];
            });

            if (!isChatOpenRef.current) {
              setUnreadMessagesMap((prev) => ({
                ...prev,
                [payload.orderId]: (prev[payload.orderId] || 0) + 1
              }));
            }
          } else {
            setUnreadMessagesMap((prev) => ({
              ...prev,
              [payload.orderId]: (prev[payload.orderId] || 0) + 1
            }));
          }
        }

        // Emitir evento para recargar datos
        window.dispatchEvent(new CustomEvent('order-updated'));
      });
    }

    socket.on('account:suspended', (payload: { status: string; reason?: string; message: string }) => {
      showTransientNotice({
        key: 'account-suspended',
        title: 'Cuenta suspendida',
        description: payload.message || 'Tu cuenta ha sido suspendida por incumplimiento de términos y condiciones.',
        tone: 'danger',
        requiresAcknowledgement: true,
        dismissible: false,
      });
    });

    return () => {
      stopRecovery();
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      for (const eventName of liveEvents) {
        socket.off(eventName);
      }
      socket.off('account:suspended');
      socket.emit('leave-room', sessionUser.id, 'CUSTOMER');
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [apiBase, sessionUser?.id, token]);

  useEffect(() => {
    if (!isCheckoutOpen || cardCheckoutDraft || showMaxCashModal || showGpsCashModal || deliveryErrorModal || locationNotice || showCardSessionNotice || transientNotice) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!checkoutRef.current?.contains(event.target as Node)) {
        closeCheckout();
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [closeCheckout, isCheckoutOpen, cardCheckoutDraft, showMaxCashModal, showGpsCashModal, deliveryErrorModal, locationNotice, showCardSessionNotice, transientNotice]);

  useEffect(() => {
    if (locationNotice && locationNoticeRef.current && !locationNoticeRef.current.open) {
      locationNoticeRef.current.showModal();
    }
  }, [locationNotice]);

  useEffect(() => {
    if (!isCheckoutOpen || (isAddingNewAddress && newAddressStep === 'search') || (!showMapForAddress && !isAddingNewAddress)) {
      teardownCheckoutMap();
      return;
    }

    let cancelled = false;

    const initCheckoutMap = (google: any) => {
      const lat = parseFloat(checkoutForm.latitude) || 19.4326;
      const lng = parseFloat(checkoutForm.longitude) || -99.1332;

      if (!checkoutMapRef.current) {
        try {
          const mapEl = document.getElementById('map-checkout');
          if (!mapEl) return;

          checkoutMapRef.current = new google.maps.Map(mapEl, {
            center: { lat, lng },
            zoom: 16,
            mapTypeControl: false,
            streetViewControl: false,
          });
        } catch (mapErr) {
          console.error('Error initializing checkout map:', mapErr);
          return;
        }
      } else {
        const currentCenter = checkoutMapRef.current.getCenter();
        if (currentCenter) {
            const dist = Math.abs(currentCenter.lat() - lat) + Math.abs(currentCenter.lng() - lng);
            if (dist > 0.0001) {
            checkoutMapRef.current.setCenter({ lat, lng });
            checkoutMapRef.current.setZoom(16);
            }
        }
      }

      if (checkoutMarkerRef.current) {
        checkoutMarkerRef.current.setPosition({ lat, lng });
        
        if (isAddingNewAddress && newAddressStep === 'details') {
          checkoutMarkerRef.current.setDraggable(true);
        } else {
          checkoutMarkerRef.current.setDraggable(false);
        }
      } else {
        checkoutMarkerRef.current = new google.maps.Marker({
          position: { lat, lng },
          map: checkoutMapRef.current,
          draggable: isAddingNewAddress && newAddressStep === 'details'
        });

        checkoutMarkerRef.current.addListener('dragend', async () => {
          const position = checkoutMarkerRef.current.getPosition();
          if (!position) return;
          const location = { lat: position.lat(), lng: position.lng() };
          
          setCheckoutForm((current) => ({
            ...current,
            latitude: String(location.lat),
            longitude: String(location.lng),
          }));

          // Collapse quick successive drags into one billable reverse-geocode request.
          if (markerGeocodeTimerRef.current) clearTimeout(markerGeocodeTimerRef.current);
          const requestSeq = ++markerGeocodeSeqRef.current;
          markerGeocodeTimerRef.current = setTimeout(() => {
            markerGeocodeTimerRef.current = null;

            try {
              const geocoder = new google.maps.Geocoder();
              geocoder.geocode({ location }, (results: any, status: any) => {
              if (requestSeq !== markerGeocodeSeqRef.current) return;
              if (status === "OK" && results && results[0]) {
                const data = results[0];
                let houseNumber = '';
                const houseComponent = data.address_components.find((c: any) => c.types.includes('street_number'));
                if (houseComponent) houseNumber = houseComponent.long_name;
                
                let street = '';
                const routeComponent = data.address_components.find((c: any) => c.types.includes('route'));
                if (routeComponent) street = routeComponent.long_name;
                
                let neighborhood = '';
                const sublocComponent = data.address_components.find((c: any) => c.types.includes('sublocality') || c.types.includes('neighborhood'));
                if (sublocComponent) neighborhood = sublocComponent.long_name;
                
                let city = '';
                const locComponent = data.address_components.find((c: any) => c.types.includes('locality'));
                if (locComponent) city = locComponent.long_name;
                
                let state = '';
                const adminComponent = data.address_components.find((c: any) => c.types.includes('administrative_area_level_1'));
                if (adminComponent) state = adminComponent.long_name;
                
                let zipCode = '';
                const zipComponent = data.address_components.find((c: any) => c.types.includes('postal_code'));
                if (zipComponent) zipCode = zipComponent.long_name;

                setCheckoutForm((current) => ({
                  ...current,
                  street: street || current.street || '',
                  number: houseNumber || current.number || '',
                  neighborhood: neighborhood || current.neighborhood || '',
                  city: city || current.city || '',
                  state: state || current.state || '',
                  zipCode: zipCode || current.zipCode || '',
                }));
                if (data.formatted_address) {
                  setAddressSearchQuery(data.formatted_address);
                }
              }
            });
            } catch (err) {
              if (requestSeq === markerGeocodeSeqRef.current) console.error('Error reverse geocoding on checkout marker drag:', err);
            }
          }, 500);
        });
      }
    };

    void ensureGoogleMapsScript().then((google) => {
      if (cancelled) return;
      if (!google || isGoogleMapsUnavailable()) {
        setCheckoutMapUnavailable(true);
        return;
      }
      setCheckoutMapUnavailable(false);
      initCheckoutMap(google);
    });

    return () => {
      cancelled = true;
    };
  }, [isCheckoutOpen, isAddingNewAddress, newAddressStep, showMapForAddress, checkoutForm.latitude, checkoutForm.longitude, teardownCheckoutMap]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const generation = checkoutGeneration.current;

    async function loadAddresses() {
      try {
        const payload = await requestJson<{ success: boolean; data: any[] }>({
          apiBase,
          path: '/customer/addresses',
          token,
          fallbackMessage: 'No se pudo cargar las direcciones.',
        });

        if (!cancelled && generation === checkoutGeneration.current && payload.success) {
          setAddresses(payload.data);
          const defaultAddr = payload.data.find((a: any) => a.isDefault) || payload.data[0];
          if (defaultAddr) {
            setSelectedAddressId(defaultAddr.id);
            setCheckoutForm((current) => ({
              ...current,
              street: defaultAddr.street || '',
              number: defaultAddr.number || '',
              neighborhood: defaultAddr.neighborhood || '',
              city: defaultAddr.city || '',
              state: defaultAddr.state || '',
              zipCode: defaultAddr.zipCode || '',
              latitude: String(defaultAddr.latitude),
              longitude: String(defaultAddr.longitude),
            }));
          } else {
            setSelectedAddressId(null);
            setCheckoutForm((current) => ({
              ...current,
              street: current.street || '',
              number: current.number || '',
              neighborhood: current.neighborhood || '',
              city: current.city || '',
              state: current.state || '',
              zipCode: current.zipCode || '',
              latitude: current.latitude || '19.4326',
              longitude: current.longitude || '-99.1332',
            }));
          }
        }
      } catch (err) {
        console.error('Error loading addresses:', err);
      }
    }

    loadAddresses();
    return () => { cancelled = true; };
  }, [token, apiBase, checkoutOwner]);

  useEffect(() => {
    const shouldLockScroll = isCartOpen || isCheckoutOpen;

    if (!shouldLockScroll) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isCartOpen, isCheckoutOpen]);

  useEffect(() => {
    if (!cartFlowReady || !rawRestaurant || cartItems.length === 0) return;
    const freshByProduct: Record<string, { price: number; discountPrice?: number | null; maxStock?: number | null }> = {};
    for (const category of rawRestaurant.categories) {
      for (const product of category.products) {
        freshByProduct[product.id] = {
          price: product.price,
          discountPrice: product.discountPrice ?? null,
          maxStock: null,
        };
      }
    }
    const updates: Array<{ productId: string; price: number; discountPrice?: number | null; maxStock?: number | null }> = [];
    for (const item of cartItems) {
      const fresh = freshByProduct[item.productId];
      if (fresh) updates.push({ productId: item.productId, price: fresh.price, discountPrice: fresh.discountPrice, maxStock: fresh.maxStock });
    }
    if (updates.length) refreshCartItemPrices(updates);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartFlowReady, isCheckoutOpen, rawRestaurant, refreshCartItemPrices, cartItems.length]);

  useEffect(() => {
    if (!activeOrder) {
      lastActiveOrderStatusRef.current = '';
      return;
    }

    const normalizedStatus = normalizeOrderStatusValue(activeOrder.status);
    const previousStatus = lastActiveOrderStatusRef.current;
    lastActiveOrderStatusRef.current = normalizedStatus;

    if (previousStatus === normalizedStatus) {
      return;
    }

    if (normalizedStatus === 'REJECTED') {
      showTransientNotice({
        key: `restaurant-order-rejected:${activeOrder.id}:${normalizedStatus}`,
        title: 'Pedido rechazado',
        description: 'El restaurante no pudo aceptar tu pedido.',
        tone: 'danger',
        requiresAcknowledgement: true,
        orderId: activeOrder.id,
        paymentMethod: activeOrder.paymentMethod,
        orderReference: activeOrder.orderReference,
      });
    }

    if (normalizedStatus === 'CANCELLED') {
      // Restaurante con motivo → modal PERSISTENTE; cualquier otro origen → aviso genérico.
      if (activeOrder.cancelledBy === 'RESTAURANT') {
        let acknowledged = false;
        try { acknowledged = localStorage.getItem(`sadel_cancel_ack_${activeOrder.id}`) === 'true'; } catch { /* noop */ }
        if (!acknowledged) setCancelledOrderNotice(current => current ?? activeOrder);
        return;
      }
      showTransientNotice({
        key: `restaurant-order-cancelled:${activeOrder.id}:${normalizedStatus}`,
        title: 'Pedido cancelado',
        description: `El pedido ${activeOrder.orderReference} fue cancelado.`,
        tone: 'danger',
      });
    }
  }, [activeOrder]);

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => {
      const optionsPrice = (item.selectedOptions || []).reduce((s, o) => s + toMoney(o.price), 0);
      return sum + (toMoney(item.price) + optionsPrice) * Math.max(0, item.quantity);
    }, 0),
    [cart]
  );

  const totalProducts = useMemo(
    () => cart.reduce((sum, item) => sum + Math.max(0, item.quantity), 0),
    [cart]
  );
  // El carrito se hidruta desde localStorage (Zustand persist): en SSR es 0.
  // Mostramos 0 en el primer render del cliente y el valor real tras el mount
  // para evitar un mismatch de hidratación (React error #418).
  const [displayCartCount, setDisplayCartCount] = useState(0);
  useEffect(() => { setDisplayCartCount(totalProducts); }, [totalProducts]);
  const cartButtonRef = useRef<HTMLButtonElement>(null);
  const cartAnimationSource = useRef<{ x: number; y: number; time: number } | null>(null);
  const previousCartCount = useRef(totalProducts);
  useEffect(() => {
    const rememberSource = (event: MouseEvent) => {
      const button = (event.target as Element | null)?.closest('button');
      if (!button || button.closest('.wl-cart-drawer') || button === cartButtonRef.current) return;
      const rect = button.getBoundingClientRect();
      cartAnimationSource.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, time: Date.now() };
    };
    document.addEventListener('click', rememberSource, true);
    return () => document.removeEventListener('click', rememberSource, true);
  }, []);
  useEffect(() => {
    const previous = previousCartCount.current;
    previousCartCount.current = totalProducts;
    const source = cartAnimationSource.current;
    if (totalProducts <= previous || !source || Date.now() - source.time > 1000) return;
    cartAnimationSource.current = null;
    const target = cartButtonRef.current;
    if (!target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const destination = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const flying = document.createElement('span');
    flying.className = 'wl-cart-flying';
    flying.setAttribute('aria-hidden', 'true');
    flying.textContent = `+${totalProducts - previous}`;
    document.body.appendChild(flying);
    const animation = flying.animate([
      { transform: `translate(${source.x}px, ${source.y}px) translate(-50%, -50%) scale(.8)`, opacity: 1, offset: 0 },
      { transform: `translate(${(source.x + destination.x) / 2}px, ${Math.min(source.y, destination.y) - 70}px) translate(-50%, -50%) scale(1.1)`, opacity: 1, offset: .5 },
      { transform: `translate(${destination.x}px, ${destination.y}px) translate(-50%, -50%) scale(.35)`, opacity: 0, offset: 1 },
    ], { duration: 650, easing: 'ease-in-out' });
    animation.onfinish = () => { flying.remove(); if (target.isConnected) target.animate([{ transform:'scale(1)', backgroundColor:'#ffffff1f', boxShadow:'0 0 0 0 #fff0' }, { transform:'scale(1.12)', backgroundColor:'#ffffff70', boxShadow:'0 0 0 8px #fff5' }, { transform:'scale(1)', backgroundColor:'#ffffff1f', boxShadow:'0 0 0 0 #fff0' }, { transform:'scale(1.06)', backgroundColor:'#ffffff55', boxShadow:'0 0 0 4px #fff3' }, { transform:'scale(1)', backgroundColor:'#ffffff1f', boxShadow:'0 0 0 0 #fff0' }], { duration: 550, easing:'ease-out' }); };
    animation.oncancel = () => flying.remove();
  }, [totalProducts]);
  const discountAmount = useMemo(
    () => cart.reduce((sum, item) => {
      const price = toMoney(item.price);
      const basePrice = item.discountPrice ? toMoney(item.discountPrice) : price;
      const discountPriceSaving = (price - basePrice) * Math.max(0, item.quantity);

      let multiBuySaving = 0;
      const buy = item.promoBuyQuantity ?? 0;
      const pay = item.promoPayQuantity ?? 0;
      if (
        item.promoType === 'MULTI_BUY' &&
        item.sellBy !== 'WEIGHT' &&
        buy > 0 &&
        pay > 0 &&
        pay < buy &&
        item.quantity >= buy
      ) {
        const groups = Math.floor(item.quantity / buy);
        const remainder = item.quantity % buy;
        const paidUnits = groups * pay + remainder;
        multiBuySaving = basePrice * (item.quantity - paidUnits);
      }

      return sum + discountPriceSaving + multiBuySaving;
    }, 0),
    [cart]
  );
  const serviceFee = toMoney(restaurant?.serviceFee);
  // Distancia efectiva: mientras se navega el menú usa la ubicación activa (para
  // coincidir con el preview de la página principal); durante el checkout usa las
  // coordenadas de la dirección de entrega ingresada. No se usa restaurant.distanceKm
  // porque el backend lo calculó con la ubicación del usuario al cargar la página y
  // quedaría desactualizado si la dirección de entrega difiere.
  const distanceKm = useMemo(() => {
    if (!restaurant || !restaurant.latitude || !restaurant.longitude) return null;

    // Coordenadas reales del formulario (dirección guardada o elegida). El
    // Zócalo centinela se descarta para no mostrar distancias falsas.
    const formLocation = customerLocationFromCoordinates(checkoutForm.latitude, checkoutForm.longitude);
    // Durante checkout manda la dirección de entrega elegida; fuera de él,
    // la ubicación activa del comensal (GPS guardado) y luego la dirección.
    const origin = isCheckoutOpen
      ? (formLocation ?? customerLocation)
      : (customerLocation ?? formLocation);
    if (!origin) return null;

    return calculateHaversineDistance(
      origin.latitude,
      origin.longitude,
      restaurant.latitude,
      restaurant.longitude
    );
  }, [restaurant, checkoutForm.latitude, checkoutForm.longitude, isCheckoutOpen, customerLocation]);

  // Envío dinámico recalculado con la distancia efectiva (dirección de entrega real
  // durante el checkout), usando la misma fórmula que el backend. El preview del
  // backend (effectiveDeliveryFee) solo se usa como respaldo.
  const deliveryFee = useMemo(() => {
    if (fulfillmentType === 'PICKUP') return 0;
    if (!restaurant) return 0;
    let fee = 0;
    if (
      typeof distanceKm === 'number' &&
      restaurant.pricingModel === 'distance' &&
      typeof restaurant.baseRate === 'number' &&
      typeof restaurant.perKmRate === 'number'
    ) {
      const extraKm = Math.max(0, distanceKm - 1);
      fee = restaurant.baseRate + extraKm * restaurant.perKmRate;
      if (typeof restaurant.minDeliveryFee === 'number') fee = Math.max(fee, restaurant.minDeliveryFee);
      if (typeof restaurant.maxDeliveryFee === 'number') fee = Math.min(fee, restaurant.maxDeliveryFee);
    } else if (restaurant.hasOwnDelivery) {
      fee = toMoney(restaurant.deliveryFee);
    } else {
      fee = toMoney(restaurant.effectiveDeliveryFee);
    }
    const effectiveSubtotal = cartSubtotal - discountAmount;
    if (
      restaurant.promoFreeDeliveryThreshold != null &&
      restaurant.promoFreeDeliveryThreshold > 0 &&
      effectiveSubtotal >= restaurant.promoFreeDeliveryThreshold
    ) {
      fee = 0;
    }
    return Math.round(fee * 100) / 100;
  }, [restaurant, distanceKm, fulfillmentType, cartSubtotal, discountAmount]);

  // Aviso amable de distancia: si el usuario está fuera del radio de entrega,
  // se explica UNA sola vez por negocio y sesión (modal) qué puede hacer:
  // recoger en tienda o agendar (tiendas).
  const [showDistanceNotice, setShowDistanceNotice] = useState(false);
  useEffect(() => {
    if (!restaurant || typeof distanceKm !== 'number' || restaurant.pickupOnly) {
      setShowDistanceNotice(false);
      return;
    }
    const radiusKm = restaurant.deliveryRadius || 3;
    if (distanceKm <= radiusKm) {
      setShowDistanceNotice(false);
      return;
    }
    let seen: string | null = null;
    try {
      seen = sessionStorage.getItem(`distanceNotice:${restaurant.id}`);
    } catch {}
    if (seen === '1') return;
    setShowDistanceNotice(true);
    try {
      sessionStorage.setItem(`distanceNotice:${restaurant.id}`, '1');
    } catch {}
  }, [restaurant, distanceKm]);

  const effectiveSubtotal = Math.max(0, cartSubtotal - discountAmount);
  const couponDiscount = promoCodeState === 'valid' && promoCodeInfo ? promoCodeInfo.discount : 0;
  const minOrderDiscount =
    restaurant?.promoMinOrderPercent != null &&
    restaurant?.promoMinOrderPercent > 0 &&
    restaurant?.promoMinOrderAmount != null &&
    restaurant?.promoMinOrderAmount > 0 &&
    effectiveSubtotal >= restaurant.promoMinOrderAmount
      ? Math.round(effectiveSubtotal * restaurant.promoMinOrderPercent / 100 * 100) / 100
      : 0;
  const [loyaltyQuote, setLoyaltyQuote] = useState<{ source: string; version: number; eligible: boolean; eligibility?: 'earned' | 'completing'; cardId?: string; discountCents?: number; gift?: { id: string; name: string } | null; rewardDescription?: string; reason?: string } | null>(null);
  const [loyaltyRevision, setLoyaltyRevision] = useState(0);
  const loyaltyQuoteVersion = useRef(0);
  const [selectedLoyaltyCard, setSelectedLoyaltyCard] = useState<string | null>(null);
  const [loyaltyReviewRequired, setLoyaltyReviewRequired] = useState(false);
  const selectedLoyaltyRef = useRef<string | null>(null);
  selectedLoyaltyRef.current = selectedLoyaltyCard;
  const [loyaltySelectionNotice, setLoyaltySelectionNotice] = useState('');
  const [loyaltyOfferOpen, setLoyaltyOfferOpen] = useState(false);
  const loyaltyOfferShown = useRef(false);
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltyQuoteFailed, setLoyaltyQuoteFailed] = useState(false);
  const loyaltyKey = JSON.stringify({ subtotalCents: Math.round(effectiveSubtotal * 100), productIds: Array.from(new Set(cart.map(item => item.productId))), otherPromotion: couponDiscount > 0 || minOrderDiscount > 0 || discountAmount > 0 || (fulfillmentType !== 'PICKUP' && restaurant?.promoFreeDeliveryThreshold != null && effectiveSubtotal >= restaurant.promoFreeDeliveryThreshold) });
  const loyaltySource = JSON.stringify([sessionUser?.id ?? null, token, loyaltyKey, loyaltyRevision]);
  // The card progress can change while the cart stays untouched (a previous
  // order is delivered or an in-person stamp is added). Refresh the quote when
  // the customer returns, when an order finishes, or before opening the cart.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') setLoyaltyRevision(value => value + 1); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  useEffect(() => {
    if (isCartOpen) setLoyaltyRevision(value => value + 1);
  }, [isCartOpen]);
  useEffect(() => {
    if (!token || !sessionUser?.id || !cart.length) { setLoyaltyQuote(null); setLoyaltyLoading(false); setLoyaltyQuoteFailed(false); return; }
    let active = true;
    setLoyaltyLoading(true);
    setLoyaltyQuoteFailed(false);
    const timer = window.setTimeout(() => {
      void requestJson<{ data: { eligible: boolean; eligibility?: 'earned' | 'completing'; cardId?: string; discountCents?: number; gift?: { id: string; name: string } | null; rewardDescription?: string; reason?: string } }>({ apiBase, token, path: '/customer/lealtad/cotizar', options: { method: 'POST', body: loyaltyKey }, retry: { attempts: 0 } })
        .then(result => { if (active) {
          setLoyaltyQuote({ ...result.data, source: loyaltySource, version: ++loyaltyQuoteVersion.current });
          if (selectedLoyaltyRef.current && (!result.data.eligible || result.data.cardId !== selectedLoyaltyRef.current)) {
            setLoyaltySelectionNotice(result.data.reason || 'La recompensa seleccionada cambió. Revisa las opciones disponibles antes de continuar.');
          }
        } })
        .catch(() => { if (active) { setLoyaltyQuote({ source: loyaltySource, version: ++loyaltyQuoteVersion.current, eligible: false }); setLoyaltyQuoteFailed(true); } })
        .finally(() => { if (active) setLoyaltyLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [apiBase, token, sessionUser?.id, loyaltyKey, loyaltySource, cart.length]);
  useEffect(() => { setSelectedLoyaltyCard(null); setGiftSelection(null); setLoyaltyReviewRequired(false); setLoyaltySelectionNotice(''); setLoyaltyOfferOpen(false); loyaltyOfferShown.current = false; }, [sessionUser?.id]);
  useEffect(() => { if (!cart.length) { setSelectedLoyaltyCard(null); setGiftSelection(null); setLoyaltyReviewRequired(false); setLoyaltySelectionNotice(''); setLoyaltyOfferOpen(false); loyaltyOfferShown.current = false; } }, [cart.length]);
  const loyaltyAvailable = Boolean(sessionUser?.id) && !loyaltyLoading && loyaltyQuote?.source === loyaltySource && loyaltyQuote.eligible;
  const giftProduct = rawRestaurant?.categories.flatMap(category => category.products).find(product => product.id === loyaltyQuote?.gift?.id);
  const giftSelectionCurrent = isGiftSelectionCurrent(giftSelection, { cardId: loyaltyQuote?.cardId, productId: loyaltyQuote?.gift?.id, userId: sessionUser?.id }, giftProduct);
  const loyaltySelectionValid = Boolean(selectedLoyaltyCard && loyaltyAvailable && selectedLoyaltyCard === loyaltyQuote?.cardId && (loyaltyQuote?.gift ? giftSelectionCurrent : !giftSelection));
  useEffect(() => {
    if (selectedLoyaltyCard && (!giftSelection || giftSelection.userId === sessionUser?.id) && !loyaltyLoading && loyaltyQuote?.source === loyaltySource && !loyaltySelectionValid) setLoyaltyReviewRequired(true);
  }, [selectedLoyaltyCard, giftSelection, sessionUser?.id, loyaltyLoading, loyaltyQuote, loyaltySource, loyaltySelectionValid]);
  const loyaltyApplied = loyaltySelectionValid && !loyaltyReviewRequired;
  const loyaltyNeedsReview = loyaltySelectionNeedsReview(selectedLoyaltyCard, loyaltyApplied);
  useEffect(() => {
    if (!loyaltyAvailable || !loyaltyQuote?.eligibility || !loyaltyQuote.cardId || loyaltyOfferShown.current || isCheckoutOpen || customizingProduct || showAuthModal || isRatingModalOpen || cancelledOrderNotice || isDetailModalOpen || isChatOpen || isHoursModalOpen || closedProductPrompt || deliveryErrorModal || locationNotice || showDistanceNotice || previewLightboxOpen) return;
    loyaltyOfferShown.current = true;
    setLoyaltyOfferOpen(true);
  }, [loyaltyAvailable, loyaltyQuote, isCheckoutOpen, customizingProduct, showAuthModal, isRatingModalOpen, cancelledOrderNotice, isDetailModalOpen, isChatOpen, isHoursModalOpen, closedProductPrompt, deliveryErrorModal, locationNotice, showDistanceNotice, previewLightboxOpen]);
  useEffect(() => { if (!loyaltyAvailable && loyaltyOfferOpen) { loyaltyOfferShown.current = false; setLoyaltyOfferOpen(false); } }, [loyaltyAvailable, loyaltyOfferOpen]);
  const loyaltyDiscount = loyaltyApplied ? (loyaltyQuote?.discountCents || 0) / 100 : 0;
  const loyaltyExtras = loyaltyApplied && loyaltyQuote?.gift ? giftExtrasCents(giftSelection?.options || []) / 100 : 0;
  const orderTotal = Math.max(0, effectiveSubtotal - couponDiscount - minOrderDiscount - loyaltyDiscount + loyaltyExtras + serviceFee + (fulfillmentType === 'PICKUP' ? 0 : deliveryFee));
  const checkoutRewardSnapshot = JSON.stringify([token, sessionUser?.id, isCheckoutOpen, cart, checkoutForm, fulfillmentType, loyaltySource, loyaltyQuote, selectedLoyaltyCard, giftSelection, giftSelectionCurrent, loyaltyReviewRequired, orderTotal]);
  const checkoutRewardSnapshotRef = useRef(checkoutRewardSnapshot);
  checkoutRewardSnapshotRef.current = checkoutRewardSnapshot;
  const checkoutValidationMessage = useMemo(() => {
    return getCheckoutValidationMessage(checkoutForm, cart, restaurant, token, fulfillmentType, promoCodeState === 'valid', loyaltyApplied && !loyaltyQuote?.gift, scheduledDeliveryAt);
  }, [cart, checkoutForm, restaurant, token, fulfillmentType, promoCodeState, loyaltyApplied, loyaltyQuote, scheduledDeliveryAt]);

function triggerHaptic(pattern: number | number[] = 10) {
  if (typeof window !== 'undefined' && navigator.vibrate) {
    navigator.vibrate(pattern);
  }
}

  const addToCart = useCallback((product: CustomerProduct, allowWhenClosed = false) => {
    if (!cartFlowReady) return;
    const hasOptions = product.optionGroups && product.optionGroups.length > 0;
    const isWeightProduct = product.sellBy === 'WEIGHT';
    const availability = getProductAvailability(product);

    if (!restaurant?.isOpen && !allowWhenClosed) {
      setClosedProductPrompt(product);
      return;
    }

    if (!availability.available) {
      setError('Este producto está agotado.');
      return;
    }

    if (hasOptions || isWeightProduct) {
      setCustomizingGift(null);
      setCustomizingProduct(product);
      setCustomizingQuantity(1);
      setCustomizingWeight(isWeightProduct ? (product.minWeightG || 100) : 0);
      setWeightInput(isWeightProduct ? String(product.minWeightG || 100) : '');
      setWeightUnit('g');
      setCustomizingInstructions('');
      setWeightLimitWarning(false);
      setWeightLimitPendingValue(0);
      const initialSelection: Record<string, any[]> = {};
      (product.optionGroups || []).forEach((group) => {
        initialSelection[group.id] = [];
      });
      setSelectedOptionsForProduct(initialSelection);
      triggerHaptic(15);
      return;
    }

    addItem({
      cartItemId: product.id,
      productId: product.id,
      name: product.name,
      price: product.price,
      discountPrice: (product as any).discountPrice,
      promoType: product.promoType,
      promoBuyQuantity: product.promoBuyQuantity,
      promoPayQuantity: product.promoPayQuantity,
      image: product.image,
      quantity: 1,
      specialInstructions: '',
      selectedOptions: [],
      sellBy: 'UNIT',
      maxStock: availability.tracked ? (product.stock ?? 0) : null,
    } as any, urlParams.restaurantId as string, restaurant?.serviceFee || 0, restaurant?.effectiveDeliveryFee || 0);
    triggerHaptic(15); // Small vibration
  }, [restaurant, addItem, urlParams.restaurantId, cartFlowReady]);

  const decreaseQuantityForProduct = useCallback((productId: string) => {
    if (!cartFlowReady) return;
    decreaseQuantity(productId);
    triggerHaptic(10);
  }, [decreaseQuantity, cartFlowReady]);

  function addCustomizedItemToCart() {
    if (!cartFlowReady) return;
    if (!customizingProduct) return;
    if (customizingProduct.sellBy === 'WEIGHT' && (!isValidWeightInput(weightInput, weightUnit, customizingProduct.minWeightG || 100, customizingProduct.maxWeightG || 5000))) return;

    for (const group of customizingProduct.optionGroups || []) {
      const selected = selectedOptionsForProduct[group.id] || [];
      if (selected.length < group.minSelection || selected.length > group.maxSelection) {
        setError(`Por favor selecciona al menos ${group.minSelection} opción(es) para ${group.name}.`);
        return;
      }
    }

    const flatSelectedOptions = Object.entries(selectedOptionsForProduct).flatMap(([groupId, opts]) => {
      const groupName = customizingProduct.optionGroups?.find((g: any) => g.id === groupId)?.name || '';
      return opts.map(o => ({
        id: o.id,
        groupId,
        groupName,
        name: o.name,
        price: o.price,
      }));
    });

    if (customizingGift) {
      const candidate = { cardId: customizingGift.cardId, productId: customizingGift.productId, userId: customizingGift.userId, options: flatSelectedOptions, instructions: customizingInstructions.trim() };
      if (!loyaltyAvailable || loyaltySource !== customizingGift.source || loyaltyQuote?.version !== customizingGift.quoteVersion || sessionUser?.id !== customizingGift.userId || loyaltyQuote?.cardId !== customizingGift.cardId || loyaltyQuote.gift?.id !== customizingGift.productId || customizingProduct.id !== customizingGift.productId || !isGiftSelectionCurrent(candidate, { cardId: loyaltyQuote.cardId, productId: loyaltyQuote.gift.id, userId: sessionUser.id }, giftProduct)) {
        setLoyaltySelectionNotice('La recompensa cambió. Vuelve a seleccionarla.');
        if (selectedLoyaltyCard) setLoyaltyReviewRequired(true);
        setCustomizingProduct(null);
        setCustomizingGift(null);
        return;
      }
      setGiftSelection(candidate);
      setSelectedLoyaltyCard(customizingGift.cardId);
      setLoyaltyReviewRequired(false);
      setCustomizingProduct(null);
      setCustomizingGift(null);
      return;
    }

    const optionFingerprint = flatSelectedOptions.map(o => o.id).sort().join(',');
    const cartItemId = `${customizingProduct.id}-${optionFingerprint || 'no-options'}-${Date.now()}`;

    const isWeightProduct = customizingProduct.sellBy === 'WEIGHT';
    const itemPrice = isWeightProduct
      ? (customizingProduct.unitPrice || 0) * customizingWeight / 1000
      : customizingProduct.price;

    const availability = getProductAvailability(customizingProduct);
    const qty = availability.tracked
      ? Math.min(customizingQuantity, availability.maxQty)
      : customizingQuantity;

    addItem({
      cartItemId,
      productId: customizingProduct.id,
      name: customizingProduct.name,
      price: itemPrice,
      discountPrice: customizingProduct.discountPrice,
      promoType: customizingProduct.promoType,
      promoBuyQuantity: customizingProduct.promoBuyQuantity,
      promoPayQuantity: customizingProduct.promoPayQuantity,
      image: customizingProduct.image,
      quantity: qty,
      specialInstructions: customizingInstructions,
      selectedOptions: flatSelectedOptions as any,
      sellBy: customizingProduct.sellBy || 'UNIT',
      weightG: isWeightProduct ? customizingWeight : null,
      unitPrice: isWeightProduct ? customizingProduct.unitPrice : null,
      maxStock: availability.tracked ? (customizingProduct.stock ?? 0) : null,
    } as any, urlParams.restaurantId as string, restaurant?.serviceFee || 0, restaurant?.effectiveDeliveryFee || 0);

    setCustomizingProduct(null);
    setWeightLimitWarning(false);
    setWeightLimitPendingValue(0);
    triggerHaptic(15);
  }

  function removeLoyalty() {
    setSelectedLoyaltyCard(null);
    setGiftSelection(null);
    setLoyaltyReviewRequired(false);
    setLoyaltySelectionNotice('');
    if (customizingGift) {
      setCustomizingGift(null);
      setCustomizingProduct(null);
    }
  }

  function applyLoyalty() {
    if (!loyaltyAvailable || !loyaltyQuote?.cardId || !sessionUser?.id) return;
    setLoyaltySelectionNotice('');
    setLoyaltyOfferOpen(false);
    if (!loyaltyQuote.gift) {
      setGiftSelection(null);
      setSelectedLoyaltyCard(loyaltyQuote.cardId);
      setLoyaltyReviewRequired(false);
      return;
    }
    const product = rawRestaurant?.categories.flatMap(category => category.products).find(item => item.id === loyaltyQuote.gift?.id);
    if (!product || product.isAvailable === false || product.isAdultOnly || (product.sellBy && product.sellBy !== 'UNIT')) {
      setLoyaltySelectionNotice('No se puede personalizar este regalo. Inténtalo más tarde.');
      return;
    }
    const previous = giftSelection?.cardId === loyaltyQuote.cardId && giftSelection.productId === product.id && giftSelection.userId === sessionUser.id ? giftSelection : null;
    if (!product.optionGroups?.length) {
      setGiftSelection({ cardId: loyaltyQuote.cardId, productId: product.id, userId: sessionUser.id, options: [], instructions: previous?.instructions || '' });
      setSelectedLoyaltyCard(loyaltyQuote.cardId);
      setLoyaltyReviewRequired(false);
      return;
    }
    const selections: Record<string, any[]> = {};
    for (const group of product.optionGroups || []) {
      selections[group.id] = (group.options || []).filter(option => option.isAvailable && previous?.options.some(selected => selected.groupId === group.id && selected.id === option.id));
    }
    setSelectedOptionsForProduct(selections);
    setCustomizingInstructions(previous?.instructions || '');
    setCustomizingQuantity(1);
    setCustomizingGift({ cardId: loyaltyQuote.cardId, productId: product.id, userId: sessionUser.id, source: loyaltySource, quoteVersion: loyaltyQuote.version });
    setCustomizingProduct(product);
  }

  const handleToggleCheckboxOption = (group: any, option: any) => {
    setSelectedOptionsForProduct((prev) => {
      const current = prev[group.id] || [];
      const isSelected = current.some((o) => o.id === option.id);
      if (isSelected) {
        return {
          ...prev,
          [group.id]: current.filter((o) => o.id !== option.id),
        };
      } else {
        if (current.length >= group.maxSelection) {
          return prev;
        }
        return {
          ...prev,
          [group.id]: [...current, option],
        };
      }
    });
    triggerHaptic(10);
  };

  const handleSelectRadioOption = (group: any, option: any) => {
    setSelectedOptionsForProduct((prev) => {
      const currentSelection = prev[group.id] || [];
      const isAlreadySelected = currentSelection.some((o: any) => o.id === option.id);
      
      if (isAlreadySelected && group.minSelection === 0) {
        return {
          ...prev,
          [group.id]: [],
        };
      }

      return {
        ...prev,
        [group.id]: [option],
      };
    });
    triggerHaptic(10);
  };

  useEffect(() => {
    if (!restaurant?.categories || menuTab !== 'home' || productSearchQuery.trim()) return;
    const header = document.querySelector<HTMLElement>('.wl-header');
    const nav = categoryNavRef.current;
    if (!nav) return;
    const search = categorySearchRef.current;
    const list = nav.querySelector<HTMLElement>('.wl-category-scroll');
    let frame = 0;
    let sections: Array<{ id: string; top: number }> = [];
    let line = 0;
    let viewportHeight = 0;
    let pageHeight = 0;
    let needsMeasure = true;
    let categoryGesture = false;
    let categoryGestureTimer: ReturnType<typeof setTimeout> | undefined;
    const elements = restaurant.categories.flatMap(({ id }) => {
      const element = categorySectionRefs.current[id];
      return element && id !== '__promotions__' ? [{ id, element }] : [];
    });
    const measure = (scrollY: number) => {
      const headerHeight = header?.getBoundingClientRect().height ?? 68;
      const searchHeight = search?.getBoundingClientRect().height ?? 0;
      search?.style.setProperty('--wl-search-header-offset', `${headerHeight}px`);
      nav.style.setProperty('--wl-category-header-offset', `${headerHeight + searchHeight}px`);
      viewportHeight = window.innerHeight;
      pageHeight = document.documentElement.scrollHeight;
      line = categoryScrollLine(headerHeight + searchHeight, nav.getBoundingClientRect().height, viewportHeight);
      sections = elements.flatMap(({ id, element }) => {
        const rect = element.getBoundingClientRect();
        return rect.height ? [{ id, top: rect.top + scrollY }] : [];
      });
      needsMeasure = false;
    };
    const update = () => {
      frame = 0;
      const scrollY = window.scrollY;
      if (needsMeasure) measure(scrollY);
      const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
      const searchRect = search?.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      const joined = Boolean(searchRect && Math.abs(searchRect.top - headerBottom) <= 2 && Math.abs(navRect.top - searchRect.bottom) <= 2);
      search?.classList.toggle('is-joined', joined);
      nav.classList.toggle('is-joined', joined);
      header?.classList.toggle('wl-controls-joined', joined);
      if (categoryScrollTargetRef.current) return;
      const last = sections[sections.length - 1];
      const viewportEnd = scrollY + viewportHeight;
      const next = viewportEnd >= pageHeight - 2 && last && last.top < viewportEnd ? last.id : stableCategoryAtScrollLine(sections, scrollY + line, activeCategoryRef.current);
      if (next !== activeCategoryRef.current) {
        activeCategoryRef.current = next;
        setActiveCategory(next);
        revealActive();
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const invalidate = () => { needsMeasure = true; schedule(); };
    const revealActive = () => {
      if (!list || categoryGesture || categoryScrollTargetRef.current) return;
      const button = Array.from(list.querySelectorAll<HTMLButtonElement>('[data-category-id]'))
        .find(element => element.dataset.categoryId === activeCategoryRef.current);
      if (!button) return;
      const viewport = list.getBoundingClientRect();
      const item = button.getBoundingClientRect();
      const delta = item.left < viewport.left ? item.left - viewport.left : item.right > viewport.right ? item.right - viewport.right : 0;
      if (Math.abs(delta) > 1) list.scrollBy({ left: delta, behavior: 'instant' });
    };
    const clearPending = () => {
      categoryScrollTargetRef.current = null;
      if (categoryScrollIdleRef.current) clearTimeout(categoryScrollIdleRef.current);
      categoryScrollIdleRef.current = null;
    };
    const onScroll = () => {
      if (categoryScrollTargetRef.current) {
        // Wait for the actual end of smooth scrolling rather than a fixed
        // travel time or the moment the target passes the tracking line.
        if (categoryScrollIdleRef.current) clearTimeout(categoryScrollIdleRef.current);
        categoryScrollIdleRef.current = setTimeout(clearPending, 180);
      }
      schedule();
    };
    const onManualScroll = (event: Event) => {
      if (list && event.target instanceof Node && list.contains(event.target)) return;
      clearPending();
      schedule();
    };
    const holdCategoryGesture = () => {
      categoryGesture = true;
      if (categoryGestureTimer) clearTimeout(categoryGestureTimer);
    };
    const releaseCategoryGesture = () => {
      if (categoryGestureTimer) clearTimeout(categoryGestureTimer);
      categoryGestureTimer = setTimeout(() => { categoryGesture = false; }, 800);
    };
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(invalidate);
    if (header) resizeObserver?.observe(header);
    if (search) resizeObserver?.observe(search);
    resizeObserver?.observe(nav);
    resizeObserver?.observe(document.body);
    for (const { element } of elements) resizeObserver?.observe(element);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onManualScroll, { passive: true });
    window.addEventListener('touchstart', onManualScroll, { passive: true });
    window.addEventListener('resize', invalidate);
    list?.addEventListener('touchstart', holdCategoryGesture, { passive: true });
    list?.addEventListener('touchend', releaseCategoryGesture, { passive: true });
    list?.addEventListener('touchcancel', releaseCategoryGesture, { passive: true });
    list?.addEventListener('pointerdown', holdCategoryGesture, { passive: true });
    window.addEventListener('pointerup', releaseCategoryGesture, { passive: true });
    window.addEventListener('pointercancel', releaseCategoryGesture, { passive: true });
    list?.addEventListener('wheel', holdCategoryGesture, { passive: true });
    list?.addEventListener('wheel', releaseCategoryGesture, { passive: true });
    schedule();
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('wheel', onManualScroll); window.removeEventListener('touchstart', onManualScroll); window.removeEventListener('resize', invalidate); list?.removeEventListener('touchstart', holdCategoryGesture); list?.removeEventListener('touchend', releaseCategoryGesture); list?.removeEventListener('touchcancel', releaseCategoryGesture); list?.removeEventListener('pointerdown', holdCategoryGesture); window.removeEventListener('pointerup', releaseCategoryGesture); window.removeEventListener('pointercancel', releaseCategoryGesture); list?.removeEventListener('wheel', holdCategoryGesture); list?.removeEventListener('wheel', releaseCategoryGesture); if (categoryGestureTimer) clearTimeout(categoryGestureTimer); resizeObserver?.disconnect(); clearPending(); if (frame) cancelAnimationFrame(frame); search?.classList.remove('is-joined'); nav.classList.remove('is-joined'); header?.classList.remove('wl-controls-joined'); };
  }, [restaurant, menuTab, productSearchQuery]);

  function goHome() {
    setMenuTab('home');
    setProductSearchQuery('');
    activeCategoryRef.current = null;
    setActiveCategory(null);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function scrollToCategory(categoryId: string) {
    const target = categorySectionRefs.current[categoryId];

    if (!target) {
      return;
    }

    activeCategoryRef.current = categoryId;
    setActiveCategory(categoryId);

    const stickyHeight = (document.querySelector('.wl-header')?.getBoundingClientRect().height ?? 68)
      + (categorySearchRef.current?.getBoundingClientRect().height ?? 0)
      + (categoryNavRef.current?.getBoundingClientRect().height ?? 0);

    const targetPosition = target.getBoundingClientRect().top + window.scrollY - stickyHeight;
    categoryScrollTargetRef.current = categoryId;
    if (categoryScrollIdleRef.current) clearTimeout(categoryScrollIdleRef.current);
    // Also clear the guard if the destination is already in place and the
    // browser therefore emits no scroll event.
    categoryScrollIdleRef.current = setTimeout(() => {
      categoryScrollTargetRef.current = null;
      categoryScrollIdleRef.current = null;
    }, 180);

    window.scrollTo({
      top: targetPosition,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  async function saveAndSelectAddress() {
    const generation = checkoutGeneration.current;
    if (!token || savingCheckoutAddressRef.current) return;

    if (!checkoutForm.street.trim()) {
      setError('Por favor, ingresa una calle válida.');
      return;
    }
    if (!checkoutForm.number.trim()) {
      setError('El número de casa/apto es obligatorio.');
      return;
    }

    savingCheckoutAddressRef.current = true;
    setSavingCheckoutAddress(true);
    try {
      setError('');
      const payload = await requestJson<{ success: boolean; data: any }>({
        apiBase,
        path: '/customer/addresses/verify',
        options: {
          method: 'POST',
          body: JSON.stringify({
            street: checkoutForm.street.trim(),
            number: checkoutForm.number.trim(),
            neighborhood: checkoutForm.neighborhood.trim() || 'Colonia',
            city: checkoutForm.city.trim() || 'Ciudad',
            state: checkoutForm.state.trim() || 'Estado',
            zipCode: checkoutForm.zipCode.trim() || '00000',
            country: checkoutForm.country.trim() || 'MX',
            reference: checkoutForm.reference.trim(),
            latitude: parseFloat(checkoutForm.latitude),
            longitude: parseFloat(checkoutForm.longitude),
            isDefault: addresses.length === 0,
          }),
        },
        token,
      });

      if (generation !== checkoutGeneration.current) return;
      if (payload.success) {
        setAddresses(current => [...current.filter(address => address.id !== payload.data.id), payload.data]);
        setSelectedAddressId(payload.data.id);
        setIsAddingNewAddress(false);
        setNewAddressStep('search');
        
        setCheckoutForm((current) => ({
          ...current,
          street: payload.data.street || '',
          number: payload.data.number || '',
          neighborhood: payload.data.neighborhood || '',
          city: payload.data.city || '',
          state: payload.data.state || '',
          zipCode: payload.data.zipCode || '',
          country: payload.data.country || current.country,
          reference: payload.data.reference || '',
          latitude: String(payload.data.latitude),
          longitude: String(payload.data.longitude),
        }));

        setCheckoutAddressSaved(true);
      }
    } catch (err) {
      if (generation !== checkoutGeneration.current) return;
      console.error('Error saving checkout address:', err);
      setError(err instanceof Error ? err.message : 'Error al guardar la dirección.');
    } finally {
      savingCheckoutAddressRef.current = false;
      setSavingCheckoutAddress(false);
    }
  }

  async function fillCheckoutWithCurrentLocation() {
    const generation = checkoutGeneration.current;
    if (locatingAddress) return;
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setLocationNotice(true);
      return;
    }

    setLocatingAddress(true);
    setError('');
    
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        if (generation !== checkoutGeneration.current) return;
        const { latitude, longitude } = position.coords;
        setCheckoutForm((current) => ({
          ...current,
          latitude: String(latitude),
          longitude: String(longitude),
        }));

        try {
            const google = await ensureGoogleMapsScript();
            if (!google) throw new Error("Google Maps not loaded");

            const geocoder = new google.maps.Geocoder();
            await new Promise<void>((resolve, reject) => geocoder.geocode({ location: { lat: latitude, lng: longitude } }, (results: any, status: any) => {
              if (generation !== checkoutGeneration.current) { resolve(); return; }
              if (status === "OK" && results && results[0]) {
                const data = results[0];
                let houseNumber = '';
                const houseComponent = data.address_components.find((c: any) => c.types.includes('street_number'));
                if (houseComponent) houseNumber = houseComponent.long_name;
                
                let street = 'Ubicación GPS';
                const routeComponent = data.address_components.find((c: any) => c.types.includes('route'));
                if (routeComponent) street = routeComponent.long_name;
                
                let neighborhood = '';
                const sublocComponent = data.address_components.find((c: any) => c.types.includes('sublocality') || c.types.includes('neighborhood'));
                if (sublocComponent) neighborhood = sublocComponent.long_name;
                
                let city = '';
                const locComponent = data.address_components.find((c: any) => c.types.includes('locality'));
                if (locComponent) city = locComponent.long_name;
                
                let state = '';
                const adminComponent = data.address_components.find((c: any) => c.types.includes('administrative_area_level_1'));
                if (adminComponent) state = adminComponent.long_name;
                
                let zipCode = '';
                const zipComponent = data.address_components.find((c: any) => c.types.includes('postal_code'));
                if (zipComponent) zipCode = zipComponent.long_name;

                setCheckoutForm((current) => ({
                  ...current,
                  street: street,
                  number: houseNumber,
                  neighborhood: neighborhood,
                  city: city,
                  state: state,
                  zipCode: zipCode,
                }));
                
                setAddressSearchQuery(data.formatted_address || 'Ubicación GPS');
                setNewAddressStep('details');
                resolve();
              } else {
                  reject(new Error('No reverse-geocoding result'));
              }
            }));
        } catch (err) {
          if (generation !== checkoutGeneration.current) return;
          console.error('Error reverse geocoding current location:', err);
          setCheckoutForm((current) => ({
            ...current,
            street: 'Ubicación GPS',
            number: '',
            neighborhood: '',
            city: '',
            state: '',
            zipCode: '',
          }));
          setAddressSearchQuery('Ubicación GPS');
          setNewAddressStep('details');
        } finally {
          setLocatingAddress(false);
        }
      },
      (err) => {
        if (generation !== checkoutGeneration.current) return;
        console.error('Error getting geolocation:', err);
        setLocatingAddress(false);
        setLocationNotice(true);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function updateCartItem(
    cartItemId: string,
    patch: Partial<Pick<CartItem, 'quantity' | 'specialInstructions'>>
  ) {
    // Los controles del menú usan esta ruta únicamente para restar una
    // unidad. Calcular el decremento bajo el lock evita perder pulsaciones.
    if (patch.quantity !== undefined) {
      decreaseQuantityForProduct(cartItemId);
      return;
    }
    updateCartItemAction(cartItemId, patch);
  }

  const cartQuantityByProduct = useMemo(() => {
    const quantities = new globalThis.Map<string, number>();
    for (const item of cart) {
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    }
    return quantities;
  }, [cart]);

  function getCartQuantity(productId: string) {
    return cartQuantityByProduct.get(productId) ?? 0;
  }

  async function getCurrentOrderLocation() {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      throw new Error('LOCATION_UNSUPPORTED');
    }

    const waitForPosition = (highAccuracy: boolean, timeoutMs: number): Promise<GeolocationPosition> =>
      new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: highAccuracy,
          timeout: timeoutMs,
          maximumAge: highAccuracy ? 0 : 120_000,
        });
      });

    let position: GeolocationPosition;
    try {
      position = await waitForPosition(false, 10_000);
      if (position.coords.accuracy > 200) {
        try {
          position = await waitForPosition(true, 12_000);
        } catch { }
      }
    } catch {
      try {
        position = await waitForPosition(true, 12_000);
      } catch {
        position = await waitForPosition(false, 10_000);
      }
    }

    return {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
      capturedAt: Date.now(),
    };
  }

  function showCouponFeedback(tone: 'success' | 'error', title: string, message?: string) {
    if (couponFeedbackTimerRef.current) {
      window.clearTimeout(couponFeedbackTimerRef.current);
    }
    setCouponFeedback({ tone, title, message });
    couponFeedbackTimerRef.current = window.setTimeout(() => {
      setCouponFeedback(null);
      couponFeedbackTimerRef.current = null;
    }, 2000);
  }

  async function validatePromoCode() {
    const generation = checkoutGeneration.current;
    const code = checkoutForm.promoCode.trim().toUpperCase();
    if (!code) return;
    if (!restaurant) {
      setPromoCodeState('invalid');
      showCouponFeedback('error', 'No se pudo validar el cupón', 'Selecciona un restaurante primero.');
      return;
    }
    setPromoCodeState('validating');
    setPromoCodeInfo(null);
    try {
      const effectiveSubtotal = Math.max(0, cartSubtotal - discountAmount);
      const payload = await requestJson<{
        success: true;
        data: { code: string; type: 'PERCENT' | 'AMOUNT' | 'FREE_DELIVERY' | 'FREE_PRODUCT'; value: number; description?: string | null; minOrderAmount?: number | null; discount: number; gift?: { id: string; name: string } | null };
      }>({
        apiBase,
        path: '/pedidos/validar-cupon',
        token,
        options: {
          method: 'POST',
          body: JSON.stringify({
            restaurantId: restaurant.id,
            promoCode: code,
            subtotal: effectiveSubtotal,
            isPickup: fulfillmentType === 'PICKUP',
            deliveryFee: deliveryFee,
          }),
        },
        fallbackMessage: 'No se pudo validar el cupón.',
      });
      if (generation !== checkoutGeneration.current) return;
      setPromoCodeState('valid');
      setPromoCodeInfo(payload.data);
      const typeLabel =
        payload.data.type === 'PERCENT'
          ? `${payload.data.value}% de descuento`
          : payload.data.type === 'AMOUNT'
            ? `-${formatCurrency(payload.data.discount)} en tu pedido`
            : payload.data.type === 'FREE_PRODUCT'
              ? `${payload.data.gift?.name || 'Producto gratis'} de regalo en tu pedido`
              : 'Envío gratis';
      showCouponFeedback('success', `Cupón ${payload.data.code} aplicado`, typeLabel);
    } catch (e: any) {
      if (generation !== checkoutGeneration.current) return;
      setPromoCodeState('invalid');
      const msg = e instanceof Error ? e.message : 'El código promocional no es válido.';
      showCouponFeedback('error', 'Cupón no válido', msg);
    }
  }

  function stopPreConfirmTimers() {
    if (preConfirmTimerRef.current !== null) {
      window.clearInterval(preConfirmTimerRef.current);
      preConfirmTimerRef.current = null;
    }
    if (preConfirmCommitTimerRef.current !== null) {
      window.clearTimeout(preConfirmCommitTimerRef.current);
      preConfirmCommitTimerRef.current = null;
    }
  }

  function clearPreConfirm() {
    if (preConfirmPhaseRef.current !== 'countdown') return;
    preConfirmPhaseRef.current = 'idle';
    stopPreConfirmTimers();
    setIsPreConfirmOpen(false);
    setPreConfirmCountdown(4);
  }

  function commitPreOrder() {
    if (preConfirmPhaseRef.current !== 'countdown') return;
    preConfirmPhaseRef.current = 'committed';
    stopPreConfirmTimers();
    setIsPreConfirmOpen(false);
    setPreConfirmCountdown(4);
    void createOrder();
  }

  function openPreConfirm() {
    if (preConfirmPhaseRef.current === 'countdown' || creatingOrderRef.current) return;
    preConfirmPhaseRef.current = 'countdown';
    setPreConfirmCountdown(4);
    setIsPreConfirmOpen(true);
    const deadline = Date.now() + 4000;
    preConfirmTimerRef.current = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setPreConfirmCountdown(remaining);
      if (remaining === 0) commitPreOrder();
    }, 100);
  }

  // The backend exposes this capability only while its private card-charge
  // gate is authorized; the restaurant must also have card payments opt-in.
  const cardEnabled = isCardPaymentEnabled(
    cardPaymentsEnabled,
    getAcceptedPaymentMethods(restaurant).includes('CREDIT_CARD'),
  );

  async function startCardCheckout() {
    if (!cardEnabled || !token || !sessionUser?.id) return;
    if (scheduledDeliveryAt) {
      const scheduleProblem = scheduledTimeError(scheduledDeliveryAt, restaurant?.operatingHours || []);
      if (scheduleProblem) {
        setError(scheduleProblem);
        setCheckoutForm(current => ({ ...current, paymentMethod: null }));
        return;
      }
    }
    const currentCart = useCartStore.getState();
    if (currentCart.error || currentCart.ownerKey !== cartOwnerForUser(sessionUser.id)) {
      setError(currentCart.error || 'Espera a que se actualice el carrito de tu cuenta.');
      return;
    }
    if (promoCodeState === 'valid') {
      setError('Los cupones aún no están disponibles con tarjeta. Quita el cupón para continuar.');
      return;
    }
    if (loyaltyLoading || (token && isCheckoutOpen && loyaltyQuote?.source !== loyaltySource)) {
      setError('Espera a que termine de consultar tu recompensa antes de confirmar.');
      return;
    }
    if (selectedLoyaltyCard && !loyaltyApplied) {
      setError('La selección del regalo cambió. Revisa tu recompensa antes de continuar.');
      return;
    }
    if (loyaltyApplied && !loyaltyQuote?.gift) {
      setError('Solo los regalos de fidelidad están disponibles con tarjeta. Quita el descuento para continuar.');
      return;
    }
    const request = ++cardCheckoutRequestRef.current;
    const rewardSnapshot = checkoutRewardSnapshot;
    const paymentCartSnapshot = JSON.stringify(useCartStore.getState().items);
    setError('');
    const form = applyDeliveryPreset(checkoutForm, deliveryPreset);

    // Con tarjeta el GPS es best-effort: un permiso denegado o un error del
    // dispositivo no bloquea el pago (las restricciones de ubicación son solo
    // para efectivo).
    let location: Awaited<ReturnType<typeof getCurrentOrderLocation>> | null = null;
    try {
      location = await getCurrentOrderLocation();
    } catch {
      // El cobro continúa sin coordenadas actuales.
    }
    if (request !== cardCheckoutRequestRef.current || rewardSnapshot !== checkoutRewardSnapshotRef.current || paymentCartSnapshot !== JSON.stringify(useCartStore.getState().items)) return;

    if (fulfillmentType !== 'PICKUP') {
      // La dirección debe existir en el backend. La verificación usa las
      // coordenadas de la dirección, no el GPS del dispositivo.
      try {
        await requestJson<{ success: boolean; data: any }>({
          apiBase,
          path: '/customer/addresses/verify',
          token,
          options: {
            method: 'POST',
            body: JSON.stringify({
              street: form.street.trim(), number: form.number.trim(),
              neighborhood: form.neighborhood.trim(), city: form.city.trim(),
              state: form.state.trim(), zipCode: form.zipCode.trim(), country: form.country.trim(),
              ...(form.reference.trim() ? { reference: form.reference.trim() } : {}),
              latitude: parseFloat(form.latitude), longitude: parseFloat(form.longitude),
            }),
          },
          fallbackMessage: 'No se pudo verificar la dirección de entrega.',
        });
      } catch {
        // La reserva puede crear la dirección; no exigimos GPS para tarjeta.
      }
    }
    if (request !== cardCheckoutRequestRef.current || rewardSnapshot !== checkoutRewardSnapshotRef.current || paymentCartSnapshot !== JSON.stringify(useCartStore.getState().items)) return;

    const body: Record<string, unknown> = {
      items: cart.map(item => ({
        productId: item.productId,
        quantity: item.quantity,
        ...(item.specialInstructions.trim() ? { specialInstructions: item.specialInstructions.trim() } : {}),
        optionIds: (item.selectedOptions || []).map(o => o.id),
        sellBy: item.sellBy || 'UNIT',
        ...(item.sellBy === 'WEIGHT' && item.weightG ? { weightG: item.weightG } : {}),
      })),
      fulfillmentType,
      paymentMethod: 'CREDIT_CARD',
      ...(scheduledDeliveryAt ? { scheduledDeliveryAt } : {}),
      ...(loyaltyApplied && loyaltyQuote?.cardId ? { loyalty: { cardId: loyaltyQuote.cardId, discountCents: loyaltyQuote.discountCents || 0, expectedTotalCents: Math.round(orderTotal * 100), ...(loyaltyQuote.gift && giftSelection ? { optionIds: giftSelection.options.map(option => option.id), specialInstructions: giftSelection.instructions } : {}) } } : {}),
      locationVerified: !!location,
      ...(location ? { currentLocation: location } : {}),
      ...(form.storeNotes.trim() || form.notes.trim()
        ? { notes: [form.storeNotes.trim() ? `Tienda: ${form.storeNotes.trim()}` : '', fulfillmentType !== 'PICKUP' && form.notes.trim() ? `Repartedor: ${form.notes.trim()}` : ''].filter(Boolean).join('\n') }
        : {}),
      ...(fulfillmentType !== 'PICKUP' ? {
        deliveryAddress: {
          street: form.street.trim(), number: form.number.trim(), neighborhood: form.neighborhood.trim(),
          city: form.city.trim(), state: form.state.trim(), zipCode: form.zipCode.trim(), country: form.country.trim(),
          ...(form.reference.trim() ? { reference: form.reference.trim() } : {}),
          latitude: parseFloat(form.latitude), longitude: parseFloat(form.longitude),
        },
      } : {}),
    };
    const draft: CardCheckoutDraft = { body, userId: sessionUser.id, restaurantId: urlParams.restaurantId, cartSnapshot: paymentCartSnapshot, savedCard: selectedSavedCard, savedCardsAvailable };
    setCardCheckoutDraft(draft);
    // El pago se monta dentro del mismo documento: una navegación completa
    // (recarga, caché de Amplify o PWA) perdería el borrador en memoria y
    // devolvería al checkout con cardNotice=unavailable.
    startCardPaymentTransition(() => setCardCheckoutDraftState(draft));
  }

  async function createOrder() {
    const orderOwner = checkoutOwner;
    const orderGeneration = checkoutGeneration.current;
    const storedCart = useCartStore.getState();
    const orderCartSnapshot = JSON.stringify(storedCart.items);
    if (storedCart.error || !orderOwner || storedCart.ownerKey !== cartOwnerForUser(orderOwner)) {
      setError(storedCart.error || 'Espera a que se actualice el carrito de tu cuenta.');
      return;
    }
    if (creatingOrderRef.current || creatingOrder || !restaurant) {
      return;
    }
    if (loyaltyLoading || (token && isCheckoutOpen && loyaltyQuote?.source !== loyaltySource)) {
      setError('Espera a que termine de consultar tu recompensa antes de confirmar.');
      return;
    }
    if (selectedLoyaltyCard && !loyaltyApplied) {
      setError('La selección del regalo cambió. Revisa tu recompensa antes de continuar.');
      return;
    }
    creatingOrderRef.current = true;
    if (checkoutValidationMessage) {
      setError(checkoutValidationMessage);
      // La guardia se libera: no se envió nada y no hay operación en curso.
      // El siguiente clic vuelve a intentarlo con normalidad.
      creatingOrderRef.current = false;
      return;
    }

    setCreatingOrder(true);
    setError('');
    const rewardSnapshot = checkoutRewardSnapshot;

    let orderRequestStarted = false;
    try {
      const normalizedCheckoutForm = applyDeliveryPreset(checkoutForm, deliveryPreset);
      let currentLocation: Awaited<ReturnType<typeof getCurrentOrderLocation>> | null = null;

      try {
        currentLocation = await getCurrentOrderLocation();
      } catch (geoError: any) {
        console.error('Geolocation error:', geoError);
        // Si falla la geolocalización por CUALQUIER motivo (denegado o error técnico del dispositivo),
        // bloqueamos el pago en efectivo para estar sincronizados con el servidor.
        if (normalizedCheckoutForm.paymentMethod === 'CASH') {
          setShowGpsCashModal(true);
          setCreatingOrder(false);
          return;
        }
      }

      // 1. Límite de Pedidos Activos (Máximo 2)
      if (activeOrderListItems.length >= 2) {
        setError('Seguridad: Ya tienes 2 pedidos en proceso. Espera a que alguno se entregue para realizar otro.');
        setCreatingOrder(false);
        return;
      }

      // 3. Límite de Monto para Pago en Efectivo (configurado por el restaurante)
      const MAX_CASH_AMOUNT = restaurant?.maxCashOrder && restaurant.maxCashOrder > 0 ? restaurant.maxCashOrder : 500;
      if (normalizedCheckoutForm.paymentMethod === 'CASH' && orderTotal > MAX_CASH_AMOUNT) {
        setShowMaxCashModal(true);
        setCreatingOrder(false);
        return;
      }

      // 4. Límite de Cobertura del Restaurante (solo para delivery)
      if (normalizedCheckoutForm.paymentMethod === 'CASH' && fulfillmentType !== 'PICKUP' && restaurant?.latitude && restaurant?.longitude) {
        const restLat = restaurant.latitude;
        const restLng = restaurant.longitude;
        const deliveryLat = parseFloat(normalizedCheckoutForm.latitude);
        const deliveryLng = parseFloat(normalizedCheckoutForm.longitude);
        
        const R = 6371;
        const dLat = (deliveryLat - restLat) * Math.PI / 180;
        const dLon = (deliveryLng - restLng) * Math.PI / 180;
        const a = 
          Math.sin(dLat/2) * Math.sin(dLat/2) +
          Math.cos(restLat * Math.PI / 180) * Math.cos(deliveryLat * Math.PI / 180) * 
          Math.sin(dLon/2) * Math.sin(dLon/2); 
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)); 
        const distanceToRestaurant = R * c;
        
        const maxRadius = restaurant.deliveryRadius || 3;
        
        if (distanceToRestaurant > maxRadius) {
          setDeliveryErrorModal(`El pago en efectivo no está disponible porque la dirección está fuera del radio de entrega (máximo ${maxRadius} km). ${cardEnabled ? 'Selecciona Tarjeta para continuar.' : 'El restaurante no tiene tarjeta habilitada; elige una dirección dentro de cobertura.'}`);
          setCreatingOrder(false);
          return;
        }
      }

      // Geolocation check (solo para delivery y pago en efectivo)
      if (fulfillmentType !== 'PICKUP' && normalizedCheckoutForm.paymentMethod === 'CASH' && currentLocation) {
        const userLat = currentLocation.latitude;
        const userLng = currentLocation.longitude;
        const deliveryLat = parseFloat(normalizedCheckoutForm.latitude);
        const deliveryLng = parseFloat(normalizedCheckoutForm.longitude);
        
        const R = 6371;
        const dLat = (deliveryLat - userLat) * Math.PI / 180;
        const dLon = (deliveryLng - userLng) * Math.PI / 180;
        const a = 
          Math.sin(dLat/2) * Math.sin(dLat/2) +
          Math.cos(userLat * Math.PI / 180) * Math.cos(deliveryLat * Math.PI / 180) * 
          Math.sin(dLon/2) * Math.sin(dLon/2); 
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)); 
        const distance = R * c;
        
        const MAX_DISTANCE_KM = 1;
        
        if (distance > MAX_DISTANCE_KM) {
          setDeliveryErrorModal(`El pago en efectivo no está disponible porque estás demasiado lejos de la dirección de entrega (${distance.toFixed(1)} km). ${cardEnabled ? 'Selecciona Tarjeta para continuar.' : 'El restaurante no tiene tarjeta habilitada; verifica tu dirección y ubicación.'}`);
          setCreatingOrder(false);
          return;
        }
      }
      const combinedNotes = [
        normalizedCheckoutForm.storeNotes.trim() ? `Tienda: ${normalizedCheckoutForm.storeNotes.trim()}` : '',
        fulfillmentType !== 'PICKUP' && normalizedCheckoutForm.notes.trim() ? `Repartidor: ${normalizedCheckoutForm.notes.trim()}` : ''
      ].filter(Boolean).join('\n');

      if (fulfillmentType !== 'PICKUP') {
      const verifiedAddressPayload = {
        street: normalizedCheckoutForm.street.trim(),
        number: normalizedCheckoutForm.number.trim(),
        neighborhood: normalizedCheckoutForm.neighborhood.trim(),
        city: normalizedCheckoutForm.city.trim(),
        state: normalizedCheckoutForm.state.trim(),
        zipCode: normalizedCheckoutForm.zipCode.trim(),
        country: normalizedCheckoutForm.country.trim(),
        ...(normalizedCheckoutForm.reference.trim()
          ? { reference: normalizedCheckoutForm.reference.trim() }
          : {}),
        latitude: parseFloat(normalizedCheckoutForm.latitude),
        longitude: parseFloat(normalizedCheckoutForm.longitude),
      };

      await requestJson<{ success: boolean; data: any }>({
        apiBase,
        path: '/customer/addresses/verify',
        token,
        options: {
          method: 'POST',
          body: JSON.stringify(verifiedAddressPayload),
        },
        fallbackMessage: 'No se pudo verificar la dirección de entrega.',
      });
      }

      if (rewardSnapshot !== checkoutRewardSnapshotRef.current) {
        setError('El pedido o la recompensa cambiaron. Revísalos antes de confirmar.');
        return;
      }
      const body: Record<string, any> = {
        restaurantId: restaurant.id,
        ...(scheduledDeliveryAt ? { scheduledDeliveryAt } : {}),
        items: cart.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          ...(item.specialInstructions.trim()
            ? { specialInstructions: item.specialInstructions.trim() }
            : {}),
          optionIds: (item.selectedOptions || []).map((o) => o.id),
          sellBy: item.sellBy || 'UNIT',
          ...(item.sellBy === 'WEIGHT' && item.weightG
            ? { weightG: item.weightG }
            : {}),
        })),
        fulfillmentType,
        paymentMethod: normalizedCheckoutForm.paymentMethod,
        ...(combinedNotes ? { notes: combinedNotes } : {}),
        locationVerified: !!currentLocation,
        ...(loyaltyApplied && loyaltyQuote?.cardId ? { loyalty: { cardId: loyaltyQuote.cardId, discountCents: loyaltyQuote.discountCents || 0, expectedTotalCents: Math.round(orderTotal * 100), ...(loyaltyQuote.gift && giftSelection ? { optionIds: giftSelection.options.map(option => option.id), specialInstructions: giftSelection.instructions } : {}) } } : {}),
        ...(promoCodeState === 'valid' && promoCodeInfo
          ? { promoCode: promoCodeInfo.code }
          : {}),
      };

      if (fulfillmentType !== 'PICKUP') {
        body.deliveryAddress = {
          street: normalizedCheckoutForm.street.trim(),
          number: normalizedCheckoutForm.number.trim(),
          neighborhood: normalizedCheckoutForm.neighborhood.trim(),
          city: normalizedCheckoutForm.city.trim(),
          state: normalizedCheckoutForm.state.trim(),
          zipCode: normalizedCheckoutForm.zipCode.trim(),
          country: normalizedCheckoutForm.country.trim(),
          ...(normalizedCheckoutForm.reference.trim()
            ? { reference: normalizedCheckoutForm.reference.trim() }
            : {}),
          latitude: parseFloat(normalizedCheckoutForm.latitude),
          longitude: parseFloat(normalizedCheckoutForm.longitude),
        };
      }
      if (currentLocation) {
        body.currentLocation = currentLocation;
      }

      // La clave se calcula con el body ya completo para que la identidad del
      // intento refleje exactamente lo que se envía (items, tipo de entrega,
      // dirección, pago, notas y cupón).
      body.clientOrderKey = ensureClientOrderKey(body, {
        userId: sessionUser?.id || '',
      });

      orderRequestStarted = true;
      const payload = await requestJson<{ success: true; data: { id: string; orderReference: string }; isDuplicate?: boolean }>({
        apiBase,
        path: '/pedidos',
        token,
        options: {
          method: 'POST',
          body: JSON.stringify(body),
        },
        fallbackMessage: 'No se pudo crear el pedido.',
      });

      if (orderGeneration !== checkoutGeneration.current) return;
      setCheckoutForm(normalizedCheckoutForm);
      if (typeof window !== 'undefined') {
        writeCheckoutProfile(window.localStorage, orderOwner, normalizedCheckoutForm);
      }

      try {
        const createdOrderPayload = await requestJson<{ success: true; data: CustomerOrderDetail }>({
          apiBase,
          path: `/me/pedidos/${payload.data.id}`,
          token,
          fallbackMessage: 'No se pudo cargar el pedido recién creado.',
        });
        if (orderGeneration !== checkoutGeneration.current) return;

        const newOrderListItem: CustomerOrderListItem = {
          id: createdOrderPayload.data.id,
          orderReference: createdOrderPayload.data.orderReference,
          dailyCounter: createdOrderPayload.data.dailyCounter,
          status: createdOrderPayload.data.status,
          totalAmount: createdOrderPayload.data.totalAmount,
          paymentMethod: createdOrderPayload.data.paymentMethod,
          createdAt: createdOrderPayload.data.createdAt,
          estimatedDeliveryTime: createdOrderPayload.data.estimatedDeliveryTime,
          restaurant: {
            id: createdOrderPayload.data.restaurant.id,
            name: createdOrderPayload.data.restaurant.name,
            logo: createdOrderPayload.data.restaurant.logo,
          },
          address: createdOrderPayload.data.address ? {
            street: createdOrderPayload.data.address.street,
            number: createdOrderPayload.data.address.number,
            neighborhood: createdOrderPayload.data.address.neighborhood,
            reference: createdOrderPayload.data.address.reference,
          } : null,
        };

        setActiveOrderListItems((prev) => [newOrderListItem, ...prev]);
        setActiveOrderDetailsMap((prev) => ({
          ...prev,
          [createdOrderPayload.data.id]: createdOrderPayload.data,
        }));
        setCarouselIndex(0);
      } catch {
        // No-op
      }

      if (orderGeneration !== checkoutGeneration.current) return;
      const currentSession = readStoredSession(storageKey);
      const currentCart = useCartStore.getState();
      if (currentSession.token && currentSession.user?.id === orderOwner &&
          currentCart.ownerKey === cartOwnerForUser(orderOwner) &&
          JSON.stringify(currentCart.items) === orderCartSnapshot) {
        await clearCartIfExpected(cartOwnerForUser(orderOwner), JSON.parse(orderCartSnapshot) as CartItem[]);
      }
      // Pedido creado y confirmado por el servidor: la próxima compra usa clave nueva.
      // Si el POST hubiera fallado/timeout, la clave se conserva para que un reintento
      // sea deduplicado por el backend (idempotencia) en vez de duplicar el pedido.
      resetClientOrderKey();
      setCheckoutForm((prev) => ({ ...prev, notes: '', storeNotes: '', promoCode: '' }));
      setPromoCodeState('idle');
      setPromoCodeInfo(null);
      setIsCouponOpen(false);
      setCouponFeedback(null);
      if (couponFeedbackTimerRef.current) {
        window.clearTimeout(couponFeedbackTimerRef.current);
        couponFeedbackTimerRef.current = null;
      }
      closeCheckout();
      recentCreatedOrderRef.current = {
        id: payload.data.id,
        orderReference: payload.data.orderReference,
        paymentMethod: checkoutForm.paymentMethod ?? undefined,
      };
      showTransientNotice({
        key: `restaurant-order-created:${payload.data.id}`,
        title: payload.isDuplicate ? 'Pedido ya recibido' : 'Pedido creado con éxito',
        description: payload.isDuplicate
          ? `Tu pedido ${payload.data.orderReference} ya había sido enviado al restaurante.`
          : 'Tu pedido fue enviado al restaurante. Espera mientras lo preparan.',
        tone: 'success',
      });
      triggerHaptic([30, 50, 30]); // Double vibration

      // Recordatorio explícito tras crear el pedido; el modal global decide si
      // ya está activo, si hay otro diálogo abierto o si debe mostrarse.
      if (!payload.isDuplicate) {
        window.dispatchEvent(new CustomEvent('sadel:open-push-prompt', { detail: { reason: 'order' } }));
      }

      // Lleva al usuario arriba para ver el banner del pedido activo y lo "late".
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
        }, 60);
      }
      setOrderCreatedPulse(true);
      if (orderCreatedPulseTimerRef.current) {
        window.clearTimeout(orderCreatedPulseTimerRef.current);
      }
      orderCreatedPulseTimerRef.current = window.setTimeout(() => {
        setOrderCreatedPulse(false);
      }, 1600);
    } catch (requestError) {
      if (orderGeneration !== checkoutGeneration.current) return;
      if (orderRequestStarted && (!(requestError instanceof ApiRequestError) || !requestError.status || requestError.status >= 500)) {
        setError('No pudimos confirmar si el pedido fue recibido. Revisa tus pedidos antes de volver a comprar; no cambies el carrito ni repitas el pedido hasta comprobarlo.');
      } else if (requestError instanceof ApiRequestError && requestError.code === 'PROMO_CODE_EXHAUSTED') {
        setPromoCodeState('invalid');
        setPromoCodeInfo(null);
        setCheckoutForm((prev) => ({ ...prev, promoCode: '' }));
        setError(requestError.message);
      } else if (requestError instanceof ApiRequestError && ['OUT_OF_DELIVERY_RANGE', 'CUSTOMER_TOO_FAR_FROM_DELIVERY_ADDRESS', 'CUSTOMER_LOCATION_REQUIRED', 'CUSTOMER_LOCATION_INVALID', 'CUSTOMER_LOCATION_LOW_ACCURACY'].includes(requestError.code || '')) {
        setDeliveryErrorModal(requestError.message);
      } else {
        setError(requestError instanceof Error ? requestError.message : 'No se pudo crear el pedido.');
      }
    } finally {
      setCreatingOrder(false);
      creatingOrderRef.current = false;
    }
  }

  function showTransientNotice({
    key,
    title,
    description,
    tone,
    requiresAcknowledgement = false,
    dismissible = true,
    orderId,
    paymentMethod,
    orderReference,
  }: {
    key: string;
    title: string;
    description: string;
    tone: 'success' | 'danger' | 'info';
    requiresAcknowledgement?: boolean;
    dismissible?: boolean;
    orderId?: string;
    paymentMethod?: string;
    orderReference?: string;
  }) {
    if (recentNoticeKeysRef.current.includes(key)) {
      return;
    }

    recentNoticeKeysRef.current = [...recentNoticeKeysRef.current.slice(-19), key];
    setTransientNotice({
      id: key,
      title,
      description,
      tone,
      requiresAcknowledgement,
      dismissible,
      orderId,
      paymentMethod,
      orderReference,
    });

    if (requiresAcknowledgement && typeof window !== 'undefined') {
      window.localStorage.setItem(
        persistentNoticeStorageKey,
        JSON.stringify({
          id: key,
          title,
          description,
          tone,
          requiresAcknowledgement,
          orderId,
          paymentMethod,
          orderReference,
        } satisfies TransientNotice)
      );
    }

    if (transientNoticeTimeoutRef.current) {
      window.clearTimeout(transientNoticeTimeoutRef.current);
    }

    if (!requiresAcknowledgement) {
      transientNoticeTimeoutRef.current = window.setTimeout(() => {
        setTransientNotice((current) => (current?.id === key ? null : current));
      }, 2200);
    }
  }



  return (
    <main
      className="wl-storefront min-h-[100dvh] text-neutral-900"
      data-order-overlay={isCartOpen || isCheckoutOpen || !!customizingProduct || showAuthModal || !!cardCheckoutDraft ? 'open' : undefined}
    >
      {showCardSessionNotice && (
        <dialog
          ref={cardSessionNoticeRef}
          onClose={() => setShowCardSessionNotice(false)}
          aria-labelledby="card-session-notice-title"
          aria-describedby="card-session-notice-description"
          className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-[28px] border border-neutral-200 bg-white p-6 text-center text-neutral-950 shadow-2xl backdrop:bg-black/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white sm:p-7"
        >
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300">
            <CreditCard className="h-7 w-7" aria-hidden="true" />
          </span>
          <h2 id="card-session-notice-title" className="mt-5 text-xl font-extrabold tracking-tight">Pago no disponible</h2>
          <p id="card-session-notice-description" className="mt-2 text-sm leading-6 text-neutral-600 dark:text-zinc-300">
            No pudimos recuperar esta sesión de pago. Si ya intentaste pagar, revisa el estado de tu pedido antes de volver a intentarlo. Si no, selecciona tarjeta de nuevo en el checkout.
          </p>
          <button type="button" autoFocus onClick={() => cardSessionNoticeRef.current?.close()} className="mt-6 min-h-12 w-full rounded-2xl bg-red-700 px-5 py-3 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">
            Entendido
          </button>
        </dialog>
      )}
      {closedProductPrompt && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-neutral-950/60 px-4 py-6 backdrop-blur-sm"
          role="dialog" aria-modal="true" aria-labelledby="closed-store-title" aria-describedby="closed-store-description"
          onKeyDown={(event) => { if (event.key === 'Escape') setClosedProductPrompt(null); }}>
          <section className="relative w-full max-w-sm overflow-hidden rounded-[28px] border border-neutral-100 bg-white px-6 pb-6 pt-7 text-center shadow-[0_28px_90px_rgba(15,15,15,0.3)] dark:border-zinc-700 dark:bg-zinc-900 sm:px-7">
            <button type="button" aria-label="Cerrar aviso" onClick={() => setClosedProductPrompt(null)} className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full text-neutral-500 transition hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:text-zinc-300 dark:hover:bg-zinc-800">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[22px] bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300">
              <Clock className="h-8 w-8" aria-hidden="true" />
            </div>
            <p className="mt-5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-red-700 dark:text-red-300">WingsLab</p>
            <h2 id="closed-store-title" className="mt-1 text-xl font-extrabold tracking-tight text-neutral-950 dark:text-white">Estamos cerrados por ahora</h2>
            <p id="closed-store-description" className="mt-2 text-sm leading-6 text-neutral-600 dark:text-zinc-300">
              Puedes agregar este producto y elegir un horario para tu pedido en el carrito.
            </p>
            {restaurant?.nextOpenTime && (
              <div className="mt-5 flex items-center gap-3 rounded-2xl border border-neutral-100 bg-neutral-50 px-4 py-3 text-left dark:border-zinc-700 dark:bg-zinc-800/70">
                <Clock className="h-5 w-5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                <div><p className="text-xs font-medium text-neutral-500 dark:text-zinc-400">Próxima apertura</p><p className="mt-0.5 text-sm font-bold text-neutral-900 dark:text-white">{restaurant.nextOpenTime}</p></div>
              </div>
            )}
            <div className="mt-6 grid gap-2">
              <button type="button" autoFocus onClick={() => {
                const product = closedProductPrompt;
                setClosedProductPrompt(null);
                addToCart(product, true);
              }} className="min-h-12 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-200">
                Agregar al carrito
              </button>
              <button type="button" onClick={() => setClosedProductPrompt(null)} className="min-h-11 rounded-2xl px-4 text-sm font-semibold text-neutral-600 transition hover:bg-neutral-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
                Seguir explorando
              </button>
            </div>
          </section>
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
        <div className="flex items-center gap-2 rounded-full border border-black/5 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 shadow-lg dark:border-white/10 dark:bg-zinc-800 dark:text-white">
          <RefreshCw aria-hidden="true" className={`h-4 w-4 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          <span>{isRefreshing ? 'Actualizando menú…' : pullDistance >= 44 ? 'Suelta para actualizar' : 'Desliza para actualizar'}</span>
        </div>
      </div>

      {transientNotice ? (
        <TransientNoticeBanner
          notice={transientNotice}
          onClose={() => {
            const wasSuspension = transientNotice.id === 'account-suspended' || transientNotice.id === 'account-suspended-v2';
            setTransientNotice(null);
            if (typeof window !== 'undefined') {
              window.localStorage.removeItem(persistentNoticeStorageKey);
              if (wasSuspension) {
                window.localStorage.removeItem(storageKey);
                setToken('');
                setSessionUser(null);
                setShowAuthModal(true);
              }
            }
          }}
          apiBase={apiBase}
          token={token || undefined}
        />
      ) : null}
      <header suppressHydrationWarning className={`wl-header wl-official-header sticky top-0 z-40 pt-[env(safe-area-inset-top)] ${headerIsPinned ? 'wl-header-pinned' : ''}`}>
        <div className="wl-official-header-inner">
          <div>
            {!sessionUser && (
              <button
                type="button"
                className="wl-header-profile"
                aria-label="Iniciar sesión o crear cuenta"
                onClick={() => setShowAuthModal(true)}
              >
                <User aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="button" onClick={goHome} className="wl-official-logo" aria-label="WingsLab, ir al inicio">
            <img className="wl-logo-on-light" src={officialWordmark.src} width={783} height={229} alt="" fetchPriority="high" />
            <img className="wl-logo-on-dark" src={officialWhiteWordmark.src} width={783} height={229} alt="" />
          </button>
          <div className="wl-header-actions-right">
            <button ref={cartButtonRef} type="button" onClick={() => setIsCartOpen(true)} className="wl-header-cart wl-official-cart" aria-label={`Abrir carrito de compra, ${displayCartCount} ${displayCartCount === 1 ? 'producto' : 'productos'}`}>
              <CartIcon strokeWidth={1.8} /><span className="wl-cart-count" aria-hidden="true">{displayCartCount > 99 ? '99+' : displayCartCount}</span>
            </button>
          </div>
        </div>
      </header>
      <CustomerNavigation active="inicio" onHome={goHome} onAuthenticated={handleLoginSuccess} onLogout={handleLogout} />

    {activeOrderListItems.length > 0 ? (
        <div className="border-b border-black/5 bg-white dark:border-zinc-800 dark:bg-neutral-900">
            <div className="mx-auto max-w-7xl px-4 py-4 md:px-6">
              <div className="relative">
              
              {/* Chevron Izquierdo */}
              {activeOrderListItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCarouselIndex((prev) => (prev > 0 ? prev - 1 : activeOrderListItems.length - 1))}
                  className="absolute -left-3 md:-left-5 top-1/2 -translate-y-1/2 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-black/10 bg-white/90 text-neutral-800 shadow-md backdrop-blur transition hover:bg-neutral-50 active:scale-95 active-scale dark:border-white/10 dark:bg-zinc-800/90 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  aria-label="Pedido anterior"
                >
                  <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
                </button>
              )}

              {/* Contenedor del Banner */}
              <div className={`transition-all duration-300 ${orderCreatedPulse ? 'animate-order-heartbeat' : ''}`}>
                {activeOrder && (
                  <CompactActiveOrderBanner
                    order={activeOrder}
                    highlighted={orderTrackingFocus}
                    onOpenHistory={() => {
                      setSelectedOrderId(activeOrder.id);
                      setIsDetailModalOpen(true);
                    }}
                    onOpenChat={() => {
                      setSelectedOrderId(activeOrder.id);
                      setIsChatOpen(true);
                      void loadChatMessages(activeOrder.id);
                    }}
                    unreadCount={unreadMessagesMap[activeOrder.id] || 0}
                    isTrackingEnabled={isTrackingEnabled}
                    setIsTrackingEnabled={(val) => {
                      if (!val) setDriverLocation(null);
                      setIsTrackingEnabled(val);
                    }}
                    driverLocation={driverLocation?.orderId === activeOrder?.id ? driverLocation : null}
                  />
                )}
              </div>

              {/* Chevron Derecho */}
              {activeOrderListItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => setCarouselIndex((prev) => (prev < activeOrderListItems.length - 1 ? prev + 1 : 0))}
                  className="absolute -right-3 md:-right-5 top-1/2 -translate-y-1/2 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-black/10 bg-white/90 text-neutral-800 shadow-md backdrop-blur transition hover:bg-neutral-50 active:scale-95 active-scale dark:border-white/10 dark:bg-zinc-800/90 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  aria-label="Siguiente pedido"
                >
                  <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
                </button>
              )}
            </div>

            {/* Puntos Indicadores */}
            {activeOrderListItems.length > 1 && (
              <div className="mt-3 flex items-center justify-center gap-1.5">
                {activeOrderListItems.map((item, idx) => {
                  const isActive = idx === carouselIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCarouselIndex(idx)}
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        isActive 
                          ? 'w-4 bg-neutral-900 shadow-sm' 
                          : 'w-1.5 bg-neutral-300 hover:bg-neutral-400'
                      }`}
                      aria-label={`Ir al pedido ${idx + 1}`}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
    ) : null}

        {/* Modal de Personalización de Producto (Uber Eats / Rappi Style) */}
        {customizingProduct && (() => {
          const isWeightProduct = customizingProduct.sellBy === 'WEIGHT';
          const optionGroups = customizingProduct.optionGroups || [];
          const selectedOptionsFlat = Object.values(selectedOptionsForProduct).flatMap(o => o);
          const basePrice = isWeightProduct
            ? (customizingProduct.unitPrice || 0) * customizingWeight / 1000
            : (customizingProduct.discountPrice ? toMoney(customizingProduct.discountPrice) : toMoney(customizingProduct.price));
          const extraPrice = customizingGift ? giftExtrasCents(selectedOptionsFlat) / 100 : selectedOptionsFlat.reduce((s, o) => s + toMoney(o.price), 0);
          const totalItemPrice = customizingGift ? extraPrice : (basePrice + extraPrice) * customizingQuantity;
          const missingGroups = optionGroups.filter((group: any) => {
            const selected = selectedOptionsForProduct[group.id] || [];
            return selected.length < group.minSelection || selected.length > group.maxSelection;
          });
          const firstMissingGroup = missingGroups[0];
          const missingCount = firstMissingGroup
            ? Math.max(1, firstMissingGroup.minSelection - (selectedOptionsForProduct[firstMissingGroup.id] || []).length)
            : 0;
          const isMissingRequired = missingGroups.length > 0;
          const invalidWeight = isWeightProduct && !isValidWeightInput(weightInput, weightUnit, customizingProduct.minWeightG || 100, customizingProduct.maxWeightG || 5000);
          const hasDiscount = !isWeightProduct && Number(customizingProduct.discountPrice) > 0 && toMoney(customizingProduct.discountPrice) < toMoney(customizingProduct.price);
          const closeCustomize = () => { setCustomizingProduct(null); setCustomizingGift(null); };

          return (
          <div className="wl-customize fixed inset-0 z-[70] flex items-end justify-center bg-black/60 backdrop-blur-md sm:items-center sm:px-6 sm:py-6" onClick={closeCustomize}>
            <div role="dialog" aria-modal="true" aria-labelledby="customize-product-title" className="relative flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[30px] border border-black/5 bg-white text-neutral-950 shadow-[0_-24px_80px_rgba(0,0,0,0.30)] animate-fade-in dark:border-zinc-800 dark:bg-neutral-900 dark:text-white sm:max-h-[90dvh] sm:rounded-[30px] sm:shadow-[0_28px_90px_rgba(0,0,0,0.32)]" onClick={(e) => e.stopPropagation()}>
              <div className="flex shrink-0 justify-center pb-0.5 pt-2 sm:hidden">
                <span className="h-1 w-10 rounded-full bg-black/15 dark:bg-white/20" aria-hidden="true" />
              </div>

              {/* Header sticky: nombre, precio y cierre */}
              <div className="shrink-0 border-b border-black/5 bg-white/95 px-4 pb-3 pt-2 backdrop-blur-xl dark:border-zinc-800 dark:bg-neutral-900/95 sm:px-6 sm:pb-4 sm:pt-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-red-600 dark:text-red-400">
                      {customizingGift ? 'Personalizar regalo' : 'Personalizar'}
                    </p>
                    <h3 id="customize-product-title" className="mt-0.5 truncate text-[1.35rem] font-black leading-tight tracking-[-0.03em] sm:text-2xl">
                      {customizingProduct.name}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {customizingGift ? (
                        <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          Regalo de lealtad
                        </span>
                      ) : isWeightProduct ? (
                        <>
                          <span className="text-[15px] font-black text-neutral-950 dark:text-white">{formatCurrency(customizingProduct.unitPrice || 0)}</span>
                          <span className="text-xs font-bold text-neutral-500 dark:text-neutral-400">/ kg</span>
                        </>
                      ) : hasDiscount ? (
                        <>
                          <span className="text-xs font-semibold text-neutral-400 line-through dark:text-neutral-500">{formatCurrency(customizingProduct.price)}</span>
                          <span className="text-[15px] font-black text-red-600 dark:text-red-400">{formatCurrency(toMoney(customizingProduct.discountPrice))}</span>
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-red-600 dark:bg-red-950/40 dark:text-red-300">Oferta</span>
                        </>
                      ) : (
                        <span className="text-[15px] font-black text-neutral-950 dark:text-white">{formatCurrency(customizingProduct.price)}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeCustomize}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-700 transition hover:bg-neutral-200 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 dark:bg-zinc-800 dark:text-neutral-200 dark:hover:bg-zinc-700 dark:focus-visible:ring-offset-neutral-900"
                    aria-label="Cerrar personalización"
                  >
                    <X className="h-[18px] w-[18px]" strokeWidth={2.4} />
                  </button>
                </div>
              </div>

              {/* Contenido desplazable */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {customizingProduct.image ? (
                  <div className="px-4 pt-4 sm:px-6 sm:pt-5">
                    <div className="relative h-36 w-full overflow-hidden rounded-[22px] bg-gradient-to-br from-neutral-100 to-neutral-200 min-[420px]:h-44 sm:h-56 dark:from-neutral-900 dark:to-neutral-950">
                      <img
                        src={customizingProduct.image}
                        className="h-full w-full cursor-zoom-in object-contain p-1.5"
                        alt={customizingProduct.name}
                        loading="eager"
                        decoding="async"
                        fetchPriority="high"
                        draggable={false}
                        onClick={() => setCustomizingLightboxOpen(true)}
                      />
                      <button
                        type="button"
                        onClick={() => setCustomizingLightboxOpen(true)}
                        aria-label="Ampliar imagen"
                        className="absolute bottom-2.5 right-2.5 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-black/45 text-white backdrop-blur-md transition hover:bg-black/60 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ) : null}

                <ImageZoomLightbox
                  open={customizingLightboxOpen && !!customizingProduct?.image}
                  images={customizingProduct?.image ? [customizingProduct.image] : []}
                  index={0}
                  onIndexChange={() => {}}
                  name={customizingProduct?.name ?? ''}
                  onClose={() => setCustomizingLightboxOpen(false)}
                />

                {/* Grupos de Modificadores */}
                <div className="space-y-3 px-4 py-4 sm:px-6 sm:py-5">
                  {optionGroups.map((group: any) => {
                    const selected = selectedOptionsForProduct[group.id] || [];
                    const isRequired = group.minSelection > 0;
                    const isLimitReached = selected.length >= group.maxSelection;
                    const isRequirementMet = selected.length >= group.minSelection && selected.length <= group.maxSelection;
                    const remaining = isRequired ? Math.max(0, group.minSelection - selected.length) : 0;
                    const selectionHelp = isRequired
                      ? group.minSelection === group.maxSelection
                        ? `Elige ${group.minSelection} ${group.minSelection === 1 ? 'opción' : 'opciones'}`
                        : `Elige entre ${group.minSelection} y ${group.maxSelection} opciones`
                      : `Opcional · hasta ${group.maxSelection}`;

                    return (
                      <section key={group.id} aria-labelledby={`option-group-${group.id}`} className="rounded-[22px] border border-black/5 bg-neutral-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/40 sm:p-4">
                        <div className="mb-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 id={`option-group-${group.id}`} className="text-[15px] font-extrabold leading-tight tracking-[-0.01em] text-neutral-950 dark:text-white sm:text-base">
                              {group.name}
                            </h4>
                            <p className="mt-0.5 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 sm:text-xs">
                              {selectionHelp}
                            </p>
                          </div>
                          {isRequired ? (
                            isRequirementMet ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200/70 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                                <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                                Listo
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                                {selected.length === 0 ? 'Requerido' : `Elige ${remaining} más`}
                              </span>
                            )
                          ) : (
                            <span className="inline-flex shrink-0 items-center rounded-full border border-black/5 bg-white px-2.5 py-1 text-[11px] font-bold text-neutral-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-neutral-400">
                              Opcional
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          {(group.options || []).map((opt: any) => {
                            const isChecked = selected.some((o) => o.id === opt.id);
                            const isSingleSelection = group.maxSelection === 1;
                            const isSelectionDisabled = isLimitReached && !isChecked && !isSingleSelection;
                            const isDisabled = !opt.isAvailable || isSelectionDisabled;

                            return (
                              <button
                                key={opt.id}
                                type="button"
                                aria-pressed={isChecked}
                                disabled={isDisabled}
                                onClick={() => {
                                  if (isSingleSelection) {
                                    handleSelectRadioOption(group, opt);
                                  } else {
                                    handleToggleCheckboxOption(group, opt);
                                  }
                                }}
                                className={`group relative flex min-h-[52px] w-full items-center gap-2.5 rounded-2xl border px-2.5 py-2.5 text-left transition duration-150 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-zinc-900 ${
                                  isChecked
                                    ? 'border-red-400 bg-red-50/80 shadow-[0_4px_14px_-6px_rgba(220,38,38,0.35)] dark:border-red-700 dark:bg-red-950/30'
                                    : 'border-black/10 bg-white hover:border-black/20 hover:bg-white dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/70'
                                } ${isDisabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}
                              >
                                {isSingleSelection ? (
                                  <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
                                    isChecked
                                      ? 'border-red-600 bg-red-600'
                                      : 'border-black/20 bg-white dark:border-zinc-600 dark:bg-zinc-800'
                                  }`}>
                                    {isChecked && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                                  </span>
                                ) : (
                                  <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] border transition ${
                                    isChecked
                                      ? 'border-red-600 bg-red-600 text-white'
                                      : 'border-black/20 bg-white dark:border-zinc-600 dark:bg-zinc-800'
                                  }`}>
                                    {isChecked && <Check className="h-3 w-3" strokeWidth={3.2} />}
                                  </span>
                                )}
                                <span className="min-w-0 flex-1">
                                  <span className={`block text-[13px] font-bold leading-tight ${isChecked ? 'text-red-950 dark:text-red-100' : 'text-neutral-900 dark:text-neutral-100'}`}>
                                    {opt.name}
                                  </span>
                                  {!opt.isAvailable ? (
                                    <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-wide text-rose-500">Agotado</span>
                                  ) : opt.price > 0 ? (
                                    <span className="mt-0.5 block text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                                      + {formatCurrency(opt.price)}
                                    </span>
                                  ) : null}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}

                  {customizingProduct.sellBy === 'WEIGHT' && (() => {
                    const minG = customizingProduct.minWeightG || 100;
                    const maxG = customizingProduct.maxWeightG || 5000;
                    const stepG = customizingProduct.stepWeightG || 100;
                    const unitPrice = customizingProduct.unitPrice || 0;
                    const weightEstimate = (unitPrice * customizingWeight) / 1000;
                    let presets: number[] = [];
                    if (customizingProduct.weightPresets) {
                      if (Array.isArray(customizingProduct.weightPresets)) {
                        presets = customizingProduct.weightPresets;
                      } else if (typeof customizingProduct.weightPresets === 'string') {
                        try { presets = JSON.parse(customizingProduct.weightPresets); } catch {}
                      }
                    }
                    presets = presets.filter((p) => p >= minG && p <= maxG);
                    if (presets.length === 0) presets = [100, 200, 300, 500, 1000].filter((p) => p >= minG && p <= maxG);
                    const formatGrams = (grams: number) => (grams >= 1000 ? `${grams / 1000}kg` : `${grams}g`);

                    const validWeight = isValidWeightInput(weightInput, weightUnit, minG, maxG);
                    const updateWeight = (value: number) => {
                      setCustomizingWeight(value);
                      setWeightInput(String(weightUnit === 'kg' ? value / 1000 : value));
                    };
                    const changeUnit = (unit: 'g' | 'kg') => {
                      if (unit === weightUnit) return;
                      const grams = weightInputGrams(weightInput, weightUnit);
                      setWeightUnit(unit);
                      if (grams !== null) setWeightInput(String(unit === 'kg' ? grams / 1000 : grams));
                    };

                    return (
                      <div className="rounded-[22px] border border-black/5 bg-neutral-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/40 sm:p-4">
                        <div className="flex items-center justify-between gap-3">
                          <label htmlFor="custom-weight" className="text-base font-bold text-neutral-950 dark:text-white">Elige el peso</label>
                          {validWeight && <div className="flex items-baseline gap-1.5 rounded-full bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 px-3.5 py-1 shadow-sm">
                            <span className="text-[13px] font-bold">≈ {formatGrams(customizingWeight)}</span>
                            <span className="h-3.5 w-px bg-white/20 dark:bg-black/20" />
                            <span className="text-[13px] font-black">{formatCurrency(weightEstimate)}</span>
                          </div>}
                        </div>

                        {presets.length > 0 && (
                          <div className="mb-5 mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label="Cantidades sugeridas">
                            {presets.map((p) => (
                              <button
                                key={p}
                                type="button"
                                onClick={() => updateWeight(p)}
                                aria-pressed={validWeight && customizingWeight === p}
                                className={`min-h-12 rounded-2xl border px-2 py-2 text-sm font-bold transition-all active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 ${
                                  validWeight && customizingWeight === p
                                    ? 'border-red-500 bg-red-50 text-red-700 shadow-sm dark:border-red-500/60 dark:bg-red-500/15 dark:text-red-300'
                                    : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                                }`}
                              >
                                {formatGrams(p)}
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="mb-2 flex items-center justify-between gap-3">
                          <span className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">Cantidad personalizada</span>
                          <div role="group" aria-label="Unidad de peso" className="flex gap-1 rounded-xl border border-neutral-200 bg-neutral-100 p-1 dark:border-zinc-700 dark:bg-zinc-800">
                            {(['g', 'kg'] as const).map((unit) => (
                              <button key={unit} type="button" onClick={() => changeUnit(unit)} aria-pressed={weightUnit === unit} aria-label={unit === 'g' ? 'Gramos' : 'Kilogramos'} className={`min-h-11 min-w-12 rounded-lg px-3 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 ${weightUnit === unit ? 'bg-red-600 text-white shadow-sm dark:bg-red-500 dark:text-white' : 'text-neutral-600 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-700'}`}>
                                {unit}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={customizingWeight <= minG}
                            onClick={() => updateWeight(Math.max(minG, customizingWeight - stepG))}
                            aria-label="Disminuir peso"
                            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-xl text-neutral-600 dark:text-neutral-200 transition ${
                              customizingWeight <= minG
                                ? 'border-black/5 opacity-30 cursor-not-allowed'
                                : 'border-black/5 hover:bg-neutral-50 dark:border-white/10 dark:hover:bg-zinc-800'
                            }`}
                          >
                            -
                          </button>
                          <div className="flex-1 relative">
                            <input
                              type="text"
                              id="custom-weight"
                              inputMode={weightUnit === 'kg' ? 'decimal' : 'numeric'}
                              value={weightInput}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setWeightInput(raw);
                                const grams = weightInputGrams(raw, weightUnit);
                                if (grams !== null && grams >= minG && grams <= maxG) setCustomizingWeight(grams);
                              }}
                              aria-invalid={!validWeight}
                              aria-describedby="weight-help"
                              className="w-full rounded-xl border border-black/10 bg-neutral-50 py-3 pl-3 pr-16 text-center text-lg font-bold text-neutral-950 outline-none focus:border-red-500 focus:ring-4 focus:ring-red-500/10 dark:border-white/15 dark:bg-zinc-800 dark:text-neutral-100"
                            />
                            <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-neutral-400">{weightUnit}</span>
                          </div>
                          <button
                            type="button"
                            disabled={customizingWeight >= maxG}
                            onClick={() => updateWeight(Math.min(maxG, customizingWeight + stepG))}
                            aria-label="Aumentar peso"
                            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-xl text-neutral-600 dark:text-neutral-200 transition ${
                              customizingWeight >= maxG
                                ? 'border-black/5 opacity-30 cursor-not-allowed'
                                : 'border-black/5 hover:bg-neutral-50 dark:border-white/10 dark:hover:bg-zinc-800'
                            }`}
                          >
                            +
                          </button>
                        </div>

                        <p id="weight-help" className={`mt-3 text-center text-xs font-medium ${validWeight ? 'text-neutral-500 dark:text-neutral-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {validWeight ? `Escribe la cantidad que prefieras · ${formatGrams(minG)} a ${formatGrams(maxG)}` : `Ingresa un peso entre ${formatGrams(minG)} y ${formatGrams(maxG)}${weightUnit === 'kg' ? ' (hasta 3 decimales)' : ' en gramos enteros'}`}
                        </p>
                      </div>
                    );
                  })()}

                  {/* Notas Especiales */}
                  <div className="border-t border-black/5 px-1 pb-1 pt-4 dark:border-zinc-800">
                    <label htmlFor="customize-notes" className="block">
                      <span className="flex items-center justify-between gap-3 text-[11px] font-extrabold uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">
                        <span>Indicaciones especiales <span className="font-semibold normal-case tracking-normal text-neutral-400 dark:text-neutral-500">(opcional)</span></span>
                        <span className="text-[10px] font-semibold tabular-nums text-neutral-400 dark:text-neutral-500">{customizingInstructions.length}/50</span>
                      </span>
                      <textarea
                        id="customize-notes"
                        rows={2}
                        value={customizingInstructions}
                        onChange={(e) => setCustomizingInstructions(e.target.value.slice(0, 50))}
                        maxLength={50}
                        placeholder="Ej. Salsa aparte, sin cebolla..."
                        className="mt-2 w-full resize-none rounded-2xl border border-black/10 bg-neutral-50 px-4 py-3 text-sm leading-5 text-neutral-950 outline-none transition placeholder:text-neutral-400 focus:border-red-400 focus:bg-white focus:ring-4 focus:ring-red-500/10 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-white dark:placeholder:text-neutral-500 dark:focus:border-red-500/70 dark:focus:bg-zinc-900"
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* Footer con cantidad, acción y total */}
              <div className="shrink-0 border-t border-black/5 bg-white/95 px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl dark:border-zinc-800 dark:bg-neutral-900/95 sm:px-6 sm:pb-4 sm:pt-4">
                {(isMissingRequired || invalidWeight) && (
                  <p id="customize-action-hint" role="status" className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold leading-4 text-amber-800 dark:text-amber-200">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                    {invalidWeight
                      ? 'Ingresa un peso válido para continuar.'
                      : firstMissingGroup
                        ? `Elige ${missingCount} ${missingCount === 1 ? 'opción' : 'opciones'} de ${firstMissingGroup.name} para continuar.`
                        : 'Completa las opciones obligatorias para continuar.'}
                  </p>
                )}
                <div className="flex items-center gap-2.5 sm:gap-3">
                  {/* Selector de Cantidad */}
                  {!customizingGift && (
                    <div className="flex shrink-0 items-center rounded-2xl border border-black/10 bg-neutral-100 p-1 dark:border-zinc-800 dark:bg-zinc-950">
                      <button
                        type="button"
                        onClick={() => setCustomizingQuantity(q => Math.max(1, q - 1))}
                        aria-label="Disminuir cantidad"
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-lg font-bold text-neutral-700 transition hover:bg-white active:scale-95 disabled:opacity-40 dark:text-neutral-200 dark:hover:bg-zinc-800"
                      >
                        −
                      </button>
                      <span className="min-w-8 text-center text-sm font-extrabold tabular-nums text-neutral-950 dark:text-white">
                        {customizingQuantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCustomizingQuantity(q => Math.max(1, Math.min(q + 1, getProductAvailability(customizingProduct).tracked ? getProductAvailability(customizingProduct).maxQty : q + 1)))}
                        aria-label="Aumentar cantidad"
                        disabled={getProductAvailability(customizingProduct).tracked && customizingQuantity >= getProductAvailability(customizingProduct).maxQty}
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-lg font-bold text-neutral-700 transition hover:bg-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:text-neutral-200 dark:hover:bg-zinc-800"
                      >
                        +
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isMissingRequired || invalidWeight}
                    onClick={addCustomizedItemToCart}
                    aria-describedby={isMissingRequired || invalidWeight ? 'customize-action-hint' : undefined}
                    className={`flex min-h-12 min-w-0 flex-1 items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-extrabold transition duration-200 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-500 disabled:shadow-none dark:focus-visible:ring-offset-neutral-900 dark:disabled:bg-zinc-800 dark:disabled:text-neutral-500 ${
                      isMissingRequired || invalidWeight
                        ? ''
                        : 'bg-[#bb0a0e] text-white shadow-[0_10px_24px_-10px_rgba(187,10,14,0.85)] hover:bg-[#a2080c] dark:bg-red-600 dark:hover:bg-red-500'
                    }`}
                  >
                    <span className="truncate">
                      {invalidWeight
                        ? 'Revisa el peso'
                        : customizingGift
                          ? 'Confirmar regalo'
                          : customizingQuantity > 1
                            ? `Agregar ${customizingQuantity}`
                            : 'Agregar'}
                    </span>
                    {!isMissingRequired && !invalidWeight && (
                      <span className={`shrink-0 rounded-xl px-2.5 py-1 text-[13px] font-black tabular-nums ${
                        customizingGift
                          ? 'bg-black/5 text-neutral-700 dark:bg-white/10 dark:text-white'
                          : 'bg-white/20 text-white'
                      }`}>
                        {customizingGift && totalItemPrice <= 0 ? 'Sin costo' : formatCurrency(totalItemPrice)}
                      </span>
                    )}
                  </button>
                </div>
              </div>

            </div>
          </div>
          );
        })()}

        {/* Modal de límite de peso */}
        {weightLimitWarning && customizingProduct && (() => {
          const maxG = customizingProduct.maxWeightG || 5000;
          const unitPrice = customizingProduct.unitPrice || 0;
          const clampedWeight = Math.min(weightLimitPendingValue || 0, maxG);
          return (
            <div
              className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-sm px-4 py-6 animate-overlay-fade"
              role="dialog"
              aria-modal="true"
              onClick={() => setWeightLimitWarning(false)}
            >
              <div
                className="relative w-full max-w-sm overflow-hidden rounded-3xl bg-white dark:bg-neutral-900 shadow-2xl ring-1 ring-black/5 dark:ring-white/10 animate-modal-pop"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="p-6">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                  <h3 className="text-center text-base font-bold text-neutral-950 dark:text-white">
                    Cantidad no disponible
                  </h3>
                  <p className="mt-2 text-center text-[13px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                    Este producto se ofrece en cantidades de hasta{' '}
                    <span className="font-bold text-neutral-800 dark:text-neutral-200">{maxG >= 1000 ? `${maxG / 1000}kg` : `${maxG}g`}</span>{' '}
                    por pedido.
                    {clampedWeight > 0 && (
                      <>
                        {' '}Te pediste{' '}
                        <span className="font-bold text-neutral-800 dark:text-neutral-200">{weightLimitPendingValue >= 1000 ? `${weightLimitPendingValue / 1000}kg` : `${weightLimitPendingValue}g`}</span>
                        {' '}({formatCurrency((unitPrice * weightLimitPendingValue) / 1000)}).
                      </>
                    )}
                  </p>
                  <div className="mt-5 flex flex-col gap-2">
                    <button
                      type="button"
                      autoFocus
                      onClick={() => {
                         setCustomizingWeight(clampedWeight);
                         setWeightInput(String(weightUnit === 'kg' ? clampedWeight / 1000 : clampedWeight));
                        setWeightLimitWarning(false);
                      }}
                      className="w-full rounded-full bg-neutral-950 dark:bg-white px-5 py-3 text-sm font-bold text-white dark:text-neutral-950 transition active:scale-[0.98]"
                    >
                      Ajustar al máximo disponible
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeightLimitWarning(false)}
                      className="w-full rounded-full px-5 py-3 text-sm font-semibold text-neutral-500 dark:text-neutral-400 transition hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      Elegir otra cantidad
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Modal de Calificación */}
        {isRatingModalOpen && (() => {
          const ratingOrder = orderToRate ? activeOrderDetailsMap[orderToRate] || null : null;
          const isPickupRating = ratingOrder ? (ratingOrder as any)?.fulfillmentType === 'PICKUP' : ratingIsPickup;
          return (
            <RatingModal
              open
              isPickup={isPickupRating}
              restaurantRating={restaurantRating}
              onRestaurantRatingChange={setRestaurantRating}
              comment={ratingComment}
              onCommentChange={setRatingComment}
              submitting={isSubmittingRating}
              onSkip={() => {
                if (orderToRate) setCelebrateLoyaltyOrder(orderToRate);
                if (orderToRate) {
                  try {
                    localStorage.setItem(`sadel_dismissed_rating_${orderToRate}`, 'true');
                  } catch (e) {}
                  setActiveOrderListItems((prev) => prev.filter((o) => o.id !== orderToRate));
                  setActiveOrderDetailsMap((prev) => {
                    const next = { ...prev };
                    delete next[orderToRate];
                    return next;
                  });
                }
                setIsRatingModalOpen(false);
                setRestaurantRating(0);
                setRatingComment('');
                setRatingIsPickup(false);
                setOrderToRate(null);
              }}
              onSubmit={async () => {
                if (!orderToRate || isSubmittingRating) return;
                setIsSubmittingRating(true);
                try {
                  const result = await submitReview({
                    apiBase,
                    storageKey,
                    orderId: orderToRate,
                    payload: {
                      rating: restaurantRating,
                      comment: ratingComment.trim() || undefined,
                    },
                    getUser: () => sessionUser,
                    onTokenRefreshed: (newToken) => setToken(newToken),
                  });
                  if (result.ok) {
                    showTransientNotice({ key: 'rating-submitted', title: '¡Gracias!', description: 'Tu calificación nos ayuda a mejorar.', tone: 'success' });
                  } else {
                    showTransientNotice({ key: 'rating-error', title: 'Error', description: result.message || 'No se pudo guardar tu calificación.', tone: 'danger' });
                    return;
                  }
                  if (orderToRate) {
                    setActiveOrderListItems((prev) => prev.filter((o) => o.id !== orderToRate));
                    setActiveOrderDetailsMap((prev) => {
                      const next = { ...prev };
                      delete next[orderToRate];
                      return next;
                    });
                  }
                  setIsRatingModalOpen(false);
                  setCelebrateLoyaltyOrder(orderToRate);
                  setRestaurantRating(0);
                  setRatingComment('');
                  setRatingIsPickup(false);
                  setOrderToRate(null);
                } finally {
                  setIsSubmittingRating(false);
                }
              }}
            />
          );
        })()}
        {celebrateLoyaltyOrder && <OrderLoyaltyCelebration orderId={celebrateLoyaltyOrder} onClose={() => setCelebrateLoyaltyOrder(null)} />}

        {/* Modal PERSISTENTE de cancelación por el restaurante (con motivo) */}
        {cancelledOrderNotice && (
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-sm px-4 py-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancelled-order-title"
          >
            <div className="relative w-full max-w-[460px] overflow-hidden rounded-[28px] border border-black/5 bg-white p-6 shadow-[0_32px_110px_rgba(15,15,15,0.35)] dark:border-white/10 dark:bg-neutral-900">
              <div className="text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-rose-100 bg-rose-50 text-rose-600">
                  <svg className="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <path d="m15 9-6 6m0-6 6 6" />
                  </svg>
                </div>
                <h3 id="cancelled-order-title" className="text-xl font-bold tracking-tight text-neutral-950 dark:text-neutral-50">
                  Pedido cancelado
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-neutral-500">
                  {cancelledOrderNotice.restaurant?.name || 'El restaurante'} canceló tu pedido{' '}
                  <strong className="text-neutral-800">{cancelledOrderNotice.orderReference}</strong>.
                </p>

                {cancelledOrderNotice.cancellationReason && (
                  <div className="mt-4 rounded-2xl border border-amber-100/70 bg-amber-50/80 p-4 text-left dark:border-amber-500/30 dark:bg-amber-500/10">
                    <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-amber-600">Motivo de la cancelación</p>
                    <p className="text-sm font-semibold leading-relaxed text-amber-900 dark:text-amber-200">
                      {cancelledOrderNotice.cancellationReason}
                    </p>
                  </div>
                )}

                {cancelledOrderNotice.paymentMethod === 'CREDIT_CARD' && (
                  <p className="mt-4 text-xs leading-relaxed text-neutral-500">
                    El reembolso total de tu pago con tarjeta se procesa automáticamente.
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    try { localStorage.setItem(`sadel_cancel_ack_${cancelledOrderNotice.id}`, 'true'); } catch { /* noop */ }
                    setCancelledOrderNotice(null);
                    loadActiveOrdersRef.current();
                  }}
                  className="mt-6 w-full rounded-full bg-neutral-950 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-neutral-800 active:scale-95"
                >
                  Entendido
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal de pedido listo para recoger (pickup) */}
        {pickupReadyOrder && (
          <div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-neutral-950/65 p-4 backdrop-blur-sm animate-overlay-fade sm:p-6"
            onClick={() => setPickupReadyOrder(null)}
          >
            <div
              ref={pickupReadyDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="pickup-ready-title"
              aria-describedby="pickup-ready-description"
              className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-[400px] flex-col overflow-hidden rounded-[28px] border border-neutral-200/70 bg-white shadow-[0_28px_80px_-20px_rgba(0,0,0,0.45)] animate-modal-pop focus:outline-none dark:border-white/10 dark:bg-zinc-900 sm:max-h-[calc(100dvh-3rem)]"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setPickupReadyOrder(null)}
                aria-label="Cerrar aviso"
                className="absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-neutral-100/90 text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:bg-white/10 dark:text-zinc-300 dark:hover:bg-white/15"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-6 sm:px-6 sm:pb-5">
                <div className="text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[18px] bg-emerald-50 text-emerald-700 ring-1 ring-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900/50">
                    <Check className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
                  </div>

                  <h3 id="pickup-ready-title" className="mt-2.5 text-[23px] font-black leading-tight tracking-tight text-neutral-950 dark:text-neutral-50">
                    Tu pedido está listo
                  </h3>
                  <p id="pickup-ready-description" className="mx-auto mt-1 max-w-[19rem] text-[13px] leading-relaxed text-neutral-500 dark:text-zinc-400">
                    Recógelo en <span className="font-semibold text-neutral-800 dark:text-zinc-200">{pickupReadyOrder.restaurant.name}</span> mostrando tu PIN.
                  </p>
                  {pickupReadyOrder.dailyCounter && (
                    <p className="mt-2 inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-neutral-600 dark:bg-white/10 dark:text-zinc-300">
                      Pedido #{String(pickupReadyOrder.dailyCounter).padStart(3, '0')}
                    </p>
                  )}
                </div>

                <div className="mt-3.5 space-y-2.5">
                  {/* PIN de recolección: elemento principal */}
                  {pickupReadyOrder.pickupPin && (
                    <div className="rounded-2xl border border-red-200/80 bg-[#fff8f7] px-3.5 py-3.5 text-center dark:border-red-500/25 dark:bg-red-950/20">
                      <p className="text-[9px] font-black uppercase tracking-[0.16em] text-red-600 dark:text-red-400">PIN de recolección</p>
                      <div aria-hidden="true" className="mt-2 flex justify-center gap-1.5">
                        {pickupReadyOrder.pickupPin.split('').map((digit, index) => (
                          <span key={`${digit}-${index}`} className="flex h-12 min-w-10 items-center justify-center rounded-xl bg-neutral-950 font-mono text-xl font-black tabular-nums text-white shadow-sm dark:bg-zinc-800 sm:text-2xl">
                            {digit}
                          </span>
                        ))}
                      </div>
                      <span className="sr-only">PIN de recolección: {pickupReadyOrder.pickupPin.split('').join(' ')}</span>
                      <p className="mt-1.5 text-[10px] leading-snug text-neutral-500 dark:text-zinc-400">
                        Muéstralo al recoger tu pedido.
                      </p>
                    </div>
                  )}

                  {/* Pago */}
                  <div className="rounded-2xl border border-neutral-200/80 bg-neutral-50 p-3.5 dark:border-white/10 dark:bg-white/[0.04]">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0 text-left">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-zinc-400">
                          {pickupReadyOrder.paymentMethod === 'CASH' ? 'Total a pagar en caja' : 'Total del pedido'}
                        </p>
                        <p className="mt-1 text-[22px] font-black leading-none tracking-tight text-neutral-900 dark:text-white">
                          {formatCurrency(pickupReadyOrder.totalAmount)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${
                          pickupReadyOrder.paymentMethod === 'CASH'
                            ? 'border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
                            : 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                        }`}>
                          {pickupReadyOrder.paymentMethod === 'CASH' ? <Banknote className="h-3.5 w-3.5" aria-hidden="true" /> : <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />}
                          {pickupReadyOrder.paymentMethod === 'CASH' ? 'Efectivo' : 'Tarjeta'}
                        </span>
                        <p className="mt-1 text-[10px] font-medium text-neutral-400 dark:text-zinc-500">
                          {pickupReadyOrder.paymentMethod === 'CASH' ? 'Paga al recoger' : 'Ya pagado en línea'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Ubicación */}
                  {(pickupReadyOrder.restaurant.address || (pickupReadyOrder.restaurant.latitude && pickupReadyOrder.restaurant.longitude)) && (
                    <div className="rounded-2xl border border-neutral-200/80 bg-white p-3.5 text-left dark:border-white/10 dark:bg-zinc-900/40">
                      <div className="flex items-start gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300">
                          <MapPin className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[9px] font-bold uppercase tracking-wider text-neutral-500 dark:text-zinc-400">Recógelo en</p>
                          <p className="mt-0.5 text-[13px] font-extrabold text-neutral-900 dark:text-white">{pickupReadyOrder.restaurant.name}</p>
                          {pickupReadyOrder.restaurant.address && (
                            <p className="mt-0.5 text-[11px] leading-relaxed text-neutral-500 dark:text-zinc-400">{pickupReadyOrder.restaurant.address}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Resumen desplegable */}
                  {pickupReadyOrder.items.length > 0 && (
                    <details className="group rounded-2xl border border-neutral-200/80 bg-white px-3.5 dark:border-white/10 dark:bg-zinc-900/40">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-[13px] font-bold text-neutral-700 outline-none focus-visible:ring-2 focus-visible:ring-red-600 dark:text-zinc-200 [&::-webkit-details-marker]:hidden">
                        <span>Ver resumen del pedido</span>
                        <span className="flex items-center gap-1 text-xs font-semibold text-neutral-400 dark:text-zinc-500">
                          {pickupReadyOrder.items.reduce((sum, item) => sum + item.quantity, 0)} art.
                          <ChevronRight className="h-4 w-4 transition group-open:rotate-90" aria-hidden="true" />
                        </span>
                      </summary>
                      <ul className="space-y-2 border-t border-neutral-100 pb-4 pt-3 text-left dark:border-white/10">
                        {pickupReadyOrder.items.map((item) => (
                          <li key={item.id} className="flex items-start gap-2 text-xs text-neutral-600 dark:text-zinc-300">
                            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-neutral-100 px-1 text-[10px] font-extrabold text-neutral-700 dark:bg-white/10 dark:text-zinc-200">
                              {item.quantity}
                            </span>
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              {item.product.name}
                              {item.specialInstructions && (
                                <span className="mt-0.5 block text-[11px] text-neutral-400 dark:text-zinc-500">Nota: {item.specialInstructions}</span>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              </div>

              {/* Footer fijo */}
              <div className="shrink-0 border-t border-neutral-200/80 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur dark:border-white/10 dark:bg-zinc-900/95 sm:px-6 sm:pb-4">
                <div className="flex flex-col gap-2">
                  {pickupReadyOrder.restaurant.latitude && pickupReadyOrder.restaurant.longitude && (
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&destination=${pickupReadyOrder.restaurant.latitude},${pickupReadyOrder.restaurant.longitude}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--wl-action)] px-4 py-2.5 text-[13px] font-bold text-white shadow-[0_8px_20px_-8px_rgba(185,28,28,0.5)] transition hover:bg-[var(--wl-action-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-2 active:scale-[0.98] dark:focus-visible:ring-offset-zinc-900"
                    >
                      <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Cómo llegar al restaurante
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPickupReadyOrder(null)}
                    className={`min-h-11 w-full rounded-2xl px-4 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-2 active:scale-[0.98] dark:focus-visible:ring-offset-zinc-900 ${
                      pickupReadyOrder.restaurant.latitude && pickupReadyOrder.restaurant.longitude
                        ? 'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-white/5'
                        : 'bg-[var(--wl-action)] text-white shadow-[0_8px_20px_-8px_rgba(185,28,28,0.5)] hover:bg-[var(--wl-action-hover)]'
                    }`}
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      {scheduleProposalOrder && (
        <ScheduleProposalModal
          order={scheduleProposalOrder}
          apiBase={apiBase}
          token={token}
          formatCurrency={formatCurrency}
          onClose={() => setScheduleProposalOrder(null)}
          showNotice={showTransientNotice}
          onAccepted={() => {
            window.dispatchEvent(new CustomEvent('order-updated'));
          }}
          onRejected={() => {
            window.dispatchEvent(new CustomEvent('order-updated'));
          }}
        />
      )}

      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        restaurantId={cartRestaurantId}
        onProceedToCheckout={(scheduledAt) => {
          if (useCartStore.getState().error) {
            setToastType('error');
            setToastMsg(useCartStore.getState().error || 'No se pudo acceder al carrito.');
            return;
          }
          setIsCartOpen(false);
          setScheduledDeliveryAt(scheduledAt ?? null);
          if (!token) {
            setShowAuthModal(true);
          } else {
            setCheckoutForm(current => ({ ...current, paymentMethod: null }));
            setIsCheckoutOpen(true);
          }
        }}
        fulfillmentType={fulfillmentType}
        onFulfillmentTypeChange={handleFulfillmentChange}
        isRestaurantOpen={restaurant?.isOpen}
        nextOpenTime={restaurant?.nextOpenTime}
        operatingHours={restaurant?.operatingHours}
        overrideServiceFee={serviceFee}
        overrideDeliveryFee={deliveryFee}
        deliveryFeePending={!restaurant || (restaurant.pricingModel === 'distance' && distanceKm === null && !(restaurant.promoFreeDeliveryThreshold && cartSubtotal - discountAmount >= restaurant.promoFreeDeliveryThreshold))}
        pickupOnly={restaurant?.pickupOnly === true}
        freeDeliveryThreshold={restaurant?.promoFreeDeliveryThreshold ?? null}
        loyaltyDiscount={loyaltyDiscount}
        loyaltyExtras={loyaltyExtras}
        loyaltyContent={<>
          {loyaltyNeedsReview && <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <p>Tu recompensa necesita revisión y no se incluirá hasta que la confirmes de nuevo o la quites.</p>
            {loyaltyAvailable && <button type="button" onClick={applyLoyalty} className="mr-4 font-semibold underline">Revisar recompensa</button>}
            <button type="button" onClick={removeLoyalty} className="font-semibold underline">Quitar recompensa</button>
          </div>}
          {loyaltyAvailable && loyaltyQuote?.eligibility && loyaltyQuote.cardId ? <><LoyaltyOfferLine
          reward={{ type: loyaltyQuote.gift ? 'gift' : 'discount', description: loyaltyQuote.gift ? `${loyaltyQuote.gift.name} · Gratis` : `${loyaltyQuote.rewardDescription || 'Recompensa'} · −${formatCurrency((loyaltyQuote.discountCents || 0) / 100)}`, image: loyaltyQuote.gift ? rawRestaurant?.categories.flatMap(category => category.products).find(product => product.id === loyaltyQuote.gift?.id)?.image : null }}
          status={loyaltyQuote.eligibility}
          applied={loyaltyApplied}
          onApply={applyLoyalty}
          onRemove={removeLoyalty}
          customization={loyaltyApplied && loyaltyQuote.gift && giftSelection ? {
            lines: [
              ...giftSelection.options.map(option => `${option.groupName}: ${option.name}${giftExtrasCents([option]) > 0 ? ` · +${formatCurrency(giftExtrasCents([option]) / 100)}` : ''}`),
              ...(giftSelection.instructions ? [`Nota: ${giftSelection.instructions}`] : []),
              ...(loyaltyExtras > 0 ? [`Extras del regalo: ${formatCurrency(loyaltyExtras)}`] : []),
            ],
            canEdit: Boolean(giftProduct?.optionGroups?.length),
            onEdit: applyLoyalty,
          } : undefined}
        />{loyaltySelectionNotice && <p role="status">{loyaltySelectionNotice}</p>}</> : loyaltyQuoteFailed || loyaltySelectionNotice ? <p role="status" className="text-xs text-neutral-500">{loyaltyQuoteFailed ? 'No se pudo consultar tu recompensa.' : loyaltySelectionNotice}</p> : null}
        </>}
      />
      {loyaltyAvailable && loyaltyQuote?.eligibility && loyaltyQuote.cardId && <LoyaltyOfferModal
        open={loyaltyOfferOpen}
        reward={{ type: loyaltyQuote.gift ? 'gift' : 'discount', description: loyaltyQuote.gift ? `${loyaltyQuote.gift.name} · Gratis` : `${loyaltyQuote.rewardDescription || 'Recompensa'} · −${formatCurrency((loyaltyQuote.discountCents || 0) / 100)}`, image: loyaltyQuote.gift ? rawRestaurant?.categories.flatMap(category => category.products).find(product => product.id === loyaltyQuote.gift?.id)?.image : null }}
        status={loyaltyQuote.eligibility}
        onClose={() => setLoyaltyOfferOpen(false)}
        onApply={applyLoyalty}
      />}

      <div ref={checkoutLayerRef} aria-hidden={!isCheckoutOpen || !!cardCheckoutDraft} inert={!isCheckoutOpen || !!cardCheckoutDraft} className={`wl-checkout-layer fixed inset-0 z-50 transition-opacity duration-300 ${isCheckoutOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
        <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={closeCheckout} />
        <div
          ref={checkoutRef}
          className={`wl-checkout absolute right-0 top-0 flex h-full w-full max-w-[580px] flex-col overflow-hidden bg-white dark:bg-[#0c0c0e] shadow-[0_0_0_1px_rgba(0,0,0,0.04),0_40px_100px_rgba(15,15,15,0.25)] sm:rounded-l-[36px] transition-[transform,opacity] duration-[350ms] ease-[cubic-bezier(0.16,1,0.3,1)] lg:bottom-auto lg:right-auto lg:left-1/2 lg:top-1/2 lg:h-auto lg:max-h-[92vh] lg:w-full lg:max-w-4xl lg:rounded-[32px] ${isCheckoutOpen ? 'translate-x-0 opacity-100 lg:-translate-x-1/2 lg:-translate-y-1/2 lg:scale-100' : 'translate-x-full opacity-100 lg:-translate-x-1/2 lg:-translate-y-1/2 lg:scale-95 lg:opacity-0'}`}
        >
            <section className="flex min-h-0 flex-1 flex-col lg:max-h-[92dvh]">
              {/* ── Header ── */}
              <div className="wl-checkout-heading sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-black/[0.04] dark:border-white/10 bg-white dark:bg-neutral-950 px-5 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="relative flex h-12 w-12 items-center justify-center rounded-[18px] bg-gradient-to-br from-[var(--accent)] to-[var(--accent-strong)] text-white shadow-lg shadow-accent/25">
                    <ClipboardCheck className="h-5 w-5" strokeWidth={1.8} />
                    {totalProducts > 0 && isCheckoutOpen && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-neutral-900 px-1 text-[10px] font-bold text-white shadow-md">
                        {totalProducts}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-neutral-400">Finalizar</p>
                    <div className="wl-checkout-title-line">
                      <h2 className="text-lg font-bold tracking-[-0.03em] text-neutral-950 dark:text-neutral-50">Confirmar pedido</h2>
                      {isPickupOnly ? (
                        <span className="wl-checkout-fulfillment wl-checkout-fulfillment--pickup">
                          <ShoppingBag aria-hidden="true" /> Solo recoger
                        </span>
                      ) : fulfillmentType === 'PICKUP' ? (
                        <span className="wl-checkout-fulfillment wl-checkout-fulfillment--pickup">
                          <Store aria-hidden="true" /> Recoger en tienda
                        </span>
                      ) : (
                        <span className="wl-checkout-fulfillment wl-checkout-fulfillment--delivery">
                          <Bike aria-hidden="true" /> Envío a domicilio
                        </span>
                      )}
                    </div>
                    {scheduledDeliveryAt && (
                      <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-soft-strong)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-strong)]">
                        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Programado: {new Date(scheduledDeliveryAt).toLocaleString('es-MX', {
                          timeZone: 'America/Mexico_City',
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeCheckout}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition-colors hover:bg-neutral-200 hover:text-neutral-700 active:scale-90 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
                  aria-label="Cerrar confirmación del pedido"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="wl-checkout-content min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] px-4 pb-8 pt-5 sm:px-5 lg:px-6">
                {/* Desktop: formulario (izq.) + pago (der.). Móvil: columna única. */}
                <div className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0 xl:gap-6">
                  <div className="space-y-4">

                  {fulfillmentType === 'PICKUP' ? (
                    <div className="rounded-[22px] border border-black/[0.04] bg-white dark:bg-neutral-900 p-3 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
                      <div className="mb-2 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-red-50 dark:bg-red-900/40">
                            <Store className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.5} />
                          </div>
                          <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-neutral-400">
                            Recoger en
                          </p>
                        </div>
                        <span className="rounded-full bg-red-50 dark:bg-red-900/40 px-2 py-0.5 text-[9px] font-bold text-[var(--accent)]">
                          Paso 1
                        </span>
                      </div>
                      <div className="overflow-hidden rounded-2xl border border-black/[0.04] dark:border-white/10 bg-gradient-to-br from-white to-neutral-50/80 dark:from-neutral-900 dark:to-zinc-900 shadow-sm">
                        <div className="p-4 pb-0">
                          <div className="flex items-start gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-strong)] shadow-sm shadow-[0_2px_8px_var(--accent-soft)]">
                              <Store className="h-5 w-5 text-white" strokeWidth={1.5} />
                            </div>
                            <div className="min-w-0 flex-1 pt-0.5">
                              <p className="text-[14px] font-bold leading-tight text-neutral-900 dark:text-neutral-100">
                                {restaurant?.name || 'Restaurante'}
                              </p>
                              {restaurant?.address && (
                                <p className="mt-0.5 text-[12px] leading-relaxed text-neutral-500 dark:text-zinc-400 line-clamp-1">
                                  {restaurant.address}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="px-4 pb-4">
                          <div className="mt-2 flex items-center gap-2 rounded-xl bg-amber-50/80 dark:bg-amber-500/10 px-3 py-2.5">
                            <div className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/20">
                              <Clock className="h-3 w-3 text-amber-700 dark:text-amber-400" strokeWidth={1.5} />
                            </div>
                            <p className="text-[11px] font-medium leading-snug text-amber-700 dark:text-amber-400">
                              Te avisaremos cuando esté listo
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                  /* ── PASO 1 (DELIVERY): DIRECCIÓN DE ENTREGA ── */
                  <div className="rounded-[22px] border border-black/[0.04] bg-white dark:bg-neutral-900 p-4 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
                    <div className="mb-4 flex items-center justify-between border-b border-black/[0.05] dark:border-white/10 pb-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-black text-white">1</span>
                        <div>
                          <h3 className="text-[13px] font-bold tracking-tight text-neutral-900 dark:text-neutral-100">Dirección de entrega</h3>
                          <p className="text-[11px] font-medium text-neutral-500 dark:text-zinc-400">¿A dónde enviamos tu pedido?</p>
                        </div>
                      </div>
                    </div>

                    {/* Modo: Mostrando Direcciones Guardadas */}
                    {addresses.length > 0 && !isAddingNewAddress && (
                      <div className="space-y-3">
                        {addresses.length > 1 && (
                          <p className="text-[12px] font-medium leading-relaxed text-neutral-500 dark:text-zinc-400">
                            Selecciona la dirección donde quieres recibir este pedido.
                          </p>
                        )}
                        <div className="grid gap-2.5" role="group" aria-label="Direcciones guardadas">
                          {addresses.map((addr) => {
                            const isSelected = selectedAddressId === addr.id;
                            const addressLine = [addr.neighborhood, addr.city, addr.state, addr.zipCode]
                              .filter(Boolean)
                              .join(', ');
                            return (
                              <button
                                key={addr.id}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => {
                                  setCheckoutAddressSaved(false);
                                  setSelectedAddressId(addr.id);
                                  const target = addr;
                                  setCheckoutForm((current) => ({
                                    ...current,
                                    street: target.street || '',
                                    number: target.number || '',
                                    neighborhood: target.neighborhood || '',
                                    city: target.city || '',
                                    state: target.state || '',
                                    zipCode: target.zipCode || '',
                                    country: target.country || current.country,
                                    reference: target.reference || '',
                                    latitude: String(target.latitude),
                                    longitude: String(target.longitude),
                                  }));
                                }}
                                className={`relative flex w-full min-w-0 flex-col rounded-2xl border-2 p-3.5 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-neutral-900 ${
                                  isSelected
                                    ? 'border-[var(--accent)] bg-[var(--menu-accent-soft)] shadow-[0_0_0_2px_var(--accent-soft-strong),0_8px_22px_rgba(15,23,42,0.08)]'
                                    : 'border-black/[0.08] bg-white hover:border-black/20 hover:bg-neutral-50 dark:border-white/15 dark:bg-zinc-800 dark:hover:border-white/25 dark:hover:bg-zinc-800/80'
                                }`}
                              >
                                <div className="flex w-full items-center justify-between gap-3">
                                  <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-neutral-600 dark:text-zinc-300">
                                    {addr.isDefault
                                      ? <><Home className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={1.8} /><span>Casa</span><span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-500 dark:bg-white/10 dark:text-zinc-300">Principal</span></>
                                      : <><MapPin className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={1.8} /><span>Dirección</span></>}
                                  </span>
                                  {isSelected ? (
                                    <span className="inline-flex min-h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] px-2.5 text-[11px] font-bold text-white shadow-sm">
                                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                                      Se entregará aquí
                                    </span>
                                  ) : (
                                    <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border-2 border-neutral-300 bg-white dark:border-zinc-500 dark:bg-zinc-800" />
                                  )}
                                </div>
                                <p className="mt-2.5 w-full text-[15px] font-bold leading-snug text-neutral-950 dark:text-white">
                                  {addr.street} {addr.number}
                                </p>
                                <p className="mt-1 w-full text-[12px] leading-relaxed text-neutral-500 dark:text-zinc-400">
                                  {addressLine || 'Agrega los detalles de esta dirección'}
                                </p>
                              </button>
                            );
                          })}

                          {/* Acción para agregar otro domicilio */}
                          <button
                            type="button"
                            onClick={() => {
                              setCheckoutAddressSaved(false);
                              setIsAddingNewAddress(true);
                              setNewAddressStep('search');
                              setAddressSearchQuery('');
                              setAddressSuggestions([]);
                              setSelectedAddressId(null);
                              setCheckoutForm((current) => ({
                                ...current,
                                street: '',
                                number: '',
                                neighborhood: '',
                                city: '',
                                state: '',
                                zipCode: '',
                                latitude: '19.4326',
                                longitude: '-99.1332',
                              }));
                            }}
                            className="flex min-h-[58px] w-full items-center gap-3 rounded-2xl border border-dashed border-[var(--accent-soft-strong)] bg-[var(--accent-soft)] px-4 py-3 text-left transition-colors hover:bg-[var(--accent-soft-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-neutral-900"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[var(--accent-strong)] shadow-sm ring-1 ring-black/[0.04] dark:bg-neutral-800 dark:ring-white/10">
                              <Plus className="h-4 w-4" strokeWidth={2.2} />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[13px] font-bold text-[var(--accent-strong)]">Agregar otra dirección</span>
                              <span className="mt-0.5 block text-[11px] text-neutral-500 dark:text-zinc-400">Para recibir este pedido en otro domicilio</span>
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Modo: Sin direcciones guardadas */}
                    {addresses.length === 0 && !isAddingNewAddress && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsAddingNewAddress(true);
                            setNewAddressStep('search');
                            setAddressSearchQuery('');
                            setAddressSuggestions([]);
                            setSelectedAddressId(null);
                            setCheckoutForm((current) => ({
                              ...current,
                              street: '',
                              number: '',
                              neighborhood: '',
                              city: '',
                              state: '',
                              zipCode: '',
                              latitude: '19.4326',
                              longitude: '-99.1332',
                            }));
                          }}
                          className="w-full rounded-2xl border border-[var(--accent)] bg-red-50 px-4 py-4 text-sm font-bold text-[var(--accent-strong)] transition-all active-scale hover:bg-[var(--accent-soft-strong)]/50 shadow-sm flex items-center justify-center gap-2 dark:bg-red-500/15 dark:text-red-200"
                        >
                          <CirclePlus className="h-4 w-4" strokeWidth={1.5} /> Agregar dirección de entrega
                        </button>
                      </div>
                    )}

                    {/* Mapa: oculto por defecto; el usuario decide verlo */}
                    {!isAddingNewAddress && addresses.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowMapForAddress((v) => (v ? null : selectedAddressId || 'checkout-form'))}
                        className={`mt-3 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-bold transition-all active:scale-95 ${
                          showMapForAddress
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-sm shadow-[0_4px_14px_var(--accent-soft)]'
                            : 'border-red-200 bg-red-50/60 text-[var(--accent)] hover:bg-[var(--accent-soft-strong)] dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300'
                        }`}
                      >
                        <Map className="h-3.5 w-3.5" strokeWidth={1.5} />
                        {showMapForAddress ? 'Ocultar mapa' : 'Ver mapa de entrega'}
                      </button>
                    )}

                    {/* Referencias del domicilio (solo direcciones guardadas) */}
                    {checkoutAddressSaved && !isAddingNewAddress && (
                      <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                        Dirección guardada y seleccionada para este pedido.
                      </p>
                    )}
                    {!isAddingNewAddress && (
                      <div className="mt-4">
                        <Field 
                          label="Referencias del domicilio" 
                          value={checkoutForm.reference} 
                          onChange={(value) => setCheckoutForm((current) => ({ ...current, reference: value }))} 
                        />
                      </div>
                    )}

                    {/* Modo: Flujo de Agregar Nueva Dirección */}
                    {isAddingNewAddress && (
                      <div className="space-y-4">
                        {newAddressStep === 'search' ? (
                          <div className="space-y-3">
                            <div className="relative">
                              <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">Buscar dirección de entrega</label>
                              <div className="mt-1.5 relative">
                                <input
                                  type="text"
                                  placeholder="Escribe calle, número y colonia..."
                                  value={addressSearchQuery}
                                  onChange={(e) => {
                                    setAddressSearchQuery(e.target.value);
                                    void searchAddress(e.target.value, setAddressSuggestions, setIsSearchingAddress);
                                  }}
                                  className="w-full rounded-2xl border border-black/10 dark:border-white/15 bg-white dark:bg-zinc-800 p-3.5 text-sm dark:text-neutral-100 focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-red-300/20 pr-10 shadow-sm transition-all placeholder:text-neutral-400 dark:placeholder:text-zinc-500"
                                />
                                {isSearchingAddress ? (
                                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-neutral-200 border-t-red-500" />
                                  </div>
                                ) : addressSearchQuery ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAddressSearchQuery('');
                                      setAddressSuggestions([]);
                                    }}
                                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 transition-colors"
                                  >
                                    ✕
                                  </button>
                                ) : null}
                              </div>

                              {addressSuggestions.length > 0 && (
                                <div className="absolute z-[999] mt-2 w-full rounded-2xl border border-black/5 dark:border-white/15 bg-white dark:bg-neutral-900 shadow-xl overflow-hidden transition-all duration-200">
                                  {addressSuggestions.map((suggestion, idx) => (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() => {
                                        handleSelectSuggestion(
                                          suggestion,
                                          setCheckoutForm,
                                          setAddressSearchQuery,
                                          setAddressSuggestions,
                                          setNewAddressStep
                                        );
                                      }}
                                      className="w-full px-4 py-3.5 text-left text-sm hover:bg-red-50/40 dark:hover:bg-neutral-800/60 border-b border-black/5 dark:border-white/10 last:border-b-0 transition-colors flex flex-col gap-0.5 dark:text-neutral-200"
                                    >
                                      <div className="flex items-center gap-2">
                                        <span className="text-[var(--accent)]"><MapPin className="h-3.5 w-3.5" strokeWidth={1.5} /></span>
                                        <p className="font-semibold text-neutral-900 dark:text-neutral-100 line-clamp-1">{suggestion.name}</p>
                                      </div>
                                      <p className="text-xs text-neutral-500 dark:text-zinc-400 truncate pl-6">{suggestion.description}</p>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => void fillCheckoutWithCurrentLocation()}
                              disabled={locatingAddress}
                              className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-2xl border border-red-300 bg-white px-4 py-3.5 text-sm font-bold text-neutral-900 shadow-sm transition hover:border-red-400 hover:bg-red-50/60 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-white dark:border-red-500/30 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-red-500/10"
                            >
                              {locatingAddress ? (
                                <span className="h-5 w-5 animate-spin rounded-full border-2 border-red-300/40 border-t-red-600 dark:border-red-400/30 dark:border-t-red-400" />
                              ) : (
                                <MapPin className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" strokeWidth={1.8} />
                              )}
                              <span>{locatingAddress ? 'Obteniendo tu ubicación...' : 'Usar mi ubicación actual'}</span>
                            </button>

                            {addresses.length > 0 && (
                              <div className="pt-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsAddingNewAddress(false);
                                    const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0];
                                    if (defaultAddr) {
                                      setSelectedAddressId(defaultAddr.id);
                                      setCheckoutForm((current) => ({
                                        ...current,
                                        street: defaultAddr.street || '',
                                        number: defaultAddr.number || '',
                                        neighborhood: defaultAddr.neighborhood || '',
                                        city: defaultAddr.city || '',
                                        state: defaultAddr.state || '',
                                        zipCode: defaultAddr.zipCode || '',
                                        latitude: String(defaultAddr.latitude),
                                        longitude: String(defaultAddr.longitude),
                                      }));
                                    }
                                  }}
                                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-xs font-bold text-neutral-600 transition-all hover:border-neutral-300 hover:text-neutral-900 active:scale-[0.98] shadow-sm dark:border-white/15 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-white/25 dark:hover:text-zinc-50"
                                >
                                  <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={2} />
                                  Ver direcciones guardadas ({addresses.length})
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-4">
                            <div className="rounded-2xl border border-neutral-100 dark:border-white/10 bg-neutral-50 dark:bg-zinc-800/70 p-3.5 flex items-start justify-between gap-3 shadow-sm">
                              <div className="flex-1 min-w-0">
                                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">Dirección base</p>
                                <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate mt-0.5">{checkoutForm.street} {checkoutForm.number}</p>
                                <p className="text-xs text-neutral-500 dark:text-zinc-400 truncate mt-0.5">{checkoutForm.neighborhood || 'Sin colonia'}, {checkoutForm.city || 'Sin ciudad'}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setNewAddressStep('search');
                                  setAddressSearchQuery('');
                                  setAddressSuggestions([]);
                                }}
                                className="rounded-xl border border-red-100 dark:border-white/15 bg-white dark:bg-zinc-800 px-3 py-1.5 text-xs font-bold text-[var(--accent)] transition hover:bg-red-50 dark:hover:bg-zinc-700 shadow-sm shrink-0"
                              >
                                Cambiar
                              </button>
                            </div>

                            <div className="flex items-center gap-2.5 rounded-2xl bg-red-50/50 dark:bg-red-500/10 px-4 py-3 text-xs text-[var(--accent-strong)] dark:text-red-200 border border-red-100 dark:border-red-500/30 shadow-sm">
                              <span className="text-base shrink-0"><MapPin className="h-4 w-4" strokeWidth={1.5} /></span>
                              <p className="font-semibold leading-relaxed">Mueve el pin en el mapa para ubicar exactamente el lugar de tu entrega.</p>
                            </div>

                            <div className="grid gap-3.5 md:grid-cols-2">
                              <Field
                                label="Número de casa / Apto / Interior"
                                value={checkoutForm.number}
                                onChange={(value) => setCheckoutForm((current) => ({ ...current, number: value }))}
                              />
                              <Field
                                label="Referencias del domicilio"
                                value={checkoutForm.reference}
                                onChange={(value) => setCheckoutForm((current) => ({ ...current, reference: value }))}
                              />
                            </div>

                            <div className="flex items-center justify-end gap-3.5 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setNewAddressStep('search');
                                  setAddressSearchQuery('');
                                  setAddressSuggestions([]);
                                }}
                                className="rounded-xl border border-black/10 bg-white px-4 py-2.5 text-xs font-bold text-neutral-600 transition hover:bg-neutral-50 shadow-sm dark:border-white/15 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                              >
                                Atrás
                              </button>
                              <button
                                type="button"
                                onClick={() => void saveAndSelectAddress()}
                                disabled={savingCheckoutAddress}
                                className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[var(--accent)] shadow-sm shadow-accent/10 disabled:opacity-60"
                              >
                                {savingCheckoutAddress ? 'Guardando…' : 'Confirmar dirección'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Google Map (aparece al seleccionar dirección o al agregar una nueva).
                        El div #map-checkout lo gestiona Google Maps en exclusiva: React no
                        debe reconciliar hijos dentro de él (provoca NotFoundError al
                        ocultar). El botón flotante vive como hermano, no como hijo. */}
                    <div className="relative mt-4">
                      <div
                        id="map-checkout"
                        className={`relative h-48 w-full rounded-2xl border border-black/5 overflow-hidden shadow-inner no-invert transition-opacity duration-300 ${checkoutMapUnavailable ? 'hidden' : (showMapForAddress || (isAddingNewAddress && newAddressStep !== 'search')) ? '' : 'hidden'}`}
                      />
                      {checkoutMapUnavailable && (showMapForAddress || (isAddingNewAddress && newAddressStep !== 'search')) && (
                        <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-black/10 bg-neutral-50 px-5 text-center dark:border-white/10 dark:bg-zinc-900">
                          <MapPin className="h-6 w-6 text-[var(--accent-strong)]" aria-hidden="true" />
                          <p className="text-[13px] font-bold text-neutral-800 dark:text-neutral-100">Mapa no disponible</p>
                          <p className="text-[11px] leading-snug text-neutral-500 dark:text-zinc-400">
                            {[checkoutForm.street, checkoutForm.number, checkoutForm.neighborhood, checkoutForm.city].filter(Boolean).join(', ') || 'Tu ubicación'}
                          </p>
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${checkoutForm.street} ${checkoutForm.number}, ${checkoutForm.neighborhood}, ${checkoutForm.city}, ${checkoutForm.state}`.trim() || `${checkoutForm.latitude},${checkoutForm.longitude}`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-2 text-[11px] font-bold text-white shadow-sm"
                          >
                            <Map className="h-3.5 w-3.5" aria-hidden="true" /> Abrir en Google Maps
                          </a>
                        </div>
                      )}
                      {showMapForAddress && !isAddingNewAddress && (
                        <button
                          type="button"
                          onClick={() => setShowMapForAddress(null)}
                          className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-full bg-white/95 px-3 py-1 text-[10px] font-bold text-neutral-600 shadow-md backdrop-blur transition-all hover:bg-white active:scale-95 dark:bg-zinc-800/95 dark:text-zinc-300 dark:hover:bg-zinc-700"
                        >
                          <X className="h-3 w-3" strokeWidth={2.5} /> Ocultar mapa
                        </button>
                      )}
                    </div>
                  </div>
                  )}

                  {/* ── PASO 2: INSTRUCCIONES (colapsable, opcional) ── */}
                  <div className="rounded-[22px] border border-red-200/80 bg-white p-4 shadow-sm dark:border-red-900/60 dark:bg-neutral-900">
                    <button
                      type="button"
                      onClick={() => setShowInstructions((v) => !v)}
                      aria-expanded={showInstructions}
                      aria-controls="checkout-instructions"
                      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl text-left transition-colors active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-red-600"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-sm font-black text-red-700 dark:bg-red-950/50 dark:text-red-300">2</span>
                        <div>
                          <h3 className="text-sm font-bold tracking-tight text-neutral-900 dark:text-neutral-100">Instrucciones</h3>
                          <p className="text-[11px] font-medium text-neutral-500 dark:text-zinc-400">Opcional · para la tienda o el repartidor</p>
                        </div>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 text-xs font-bold text-red-700 dark:text-red-300">{showInstructions ? 'Cerrar' : 'Agregar'}<ChevronUp aria-hidden="true" className={`h-4 w-4 transition-transform duration-200 ${showInstructions ? '' : 'rotate-180'}`} strokeWidth={2.5} /></span>
                    </button>
                    {showInstructions && (
                    <div id="checkout-instructions" className="mt-4 space-y-3.5">
                      <Field 
                        label="Instrucciones para la tienda" 
                        value={checkoutForm.storeNotes} 
                        onChange={(value) => setCheckoutForm((current) => ({ ...current, storeNotes: value }))} 
                      />

                      {fulfillmentType !== 'PICKUP' && (
                      <Field 
                        label="Instrucciones para el repartidor" 
                        value={checkoutForm.notes} 
                        onChange={(value) => setCheckoutForm((current) => ({ ...current, notes: value }))} 
                      />
                      )}
                    </div>
                    )}
                  </div>

                  {loyaltyNeedsReview && <div role="alert" className="wl-checkout-loyalty-error">
                    <p>Tu recompensa necesita revisión. Confírmala de nuevo o quítala antes de continuar.</p>
                    {loyaltyAvailable && <button type="button" onClick={applyLoyalty} className="mr-4 font-semibold underline">Revisar recompensa</button>}
                    <button type="button" onClick={removeLoyalty} className="font-semibold underline">Quitar recompensa</button>
                  </div>}
                  {loyaltyQuoteFailed && loyaltyQuote?.source === loyaltySource && <p role="status" className="wl-checkout-loyalty-error">No se pudo consultar tu recompensa.{!selectedLoyaltyCard && ' Puedes continuar sin usarla.'}</p>}
                  {!loyaltyQuoteFailed && loyaltySelectionNotice && <p role="status" className="wl-checkout-loyalty-error">{loyaltySelectionNotice}</p>}
                  {loyaltyApplied && loyaltyQuote && !loyaltyQuote.gift && checkoutForm.paymentMethod === 'CREDIT_CARD' && (
                    <div className="wl-checkout-loyalty-error" role="status">
                      <p>El descuento de fidelidad no está disponible con tarjeta. Elige efectivo o quita la recompensa.</p>
                      <button type="button" onClick={removeLoyalty} className="mt-2 font-semibold underline">Quitar recompensa</button>
                    </div>
                  )}
                  {/* ── PASO 2.5: CUPÓN (opcional, colapsable) ── */}
                  <div className="rounded-[22px] border border-red-200/80 bg-white p-4 shadow-sm dark:border-red-900/60 dark:bg-neutral-900">
                    <button
                      type="button"
                      onClick={() => setIsCouponOpen((v) => !v)}
                      aria-expanded={isCouponOpen}
                      aria-controls="checkout-coupon"
                      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl text-left transition-colors active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-red-600"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300">
                          <Ticket className="h-4 w-4" strokeWidth={1.8} />
                        </span>
                        <div>
                          <h3 className="text-sm font-bold tracking-tight text-neutral-900 dark:text-neutral-100">Cupón de descuento</h3>
                          <p className="text-[11px] font-medium text-neutral-500 dark:text-zinc-400">¿Tienes un código? Aplícalo aquí</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {promoCodeState === 'valid' && promoCodeInfo && !isCouponOpen && (
                          <span className="text-[11px] font-black text-emerald-600">-{formatCurrency(promoCodeInfo.discount)}</span>
                        )}
                        <span className="flex items-center gap-1 text-xs font-bold text-red-700 dark:text-red-300">{isCouponOpen ? 'Cerrar' : promoCodeState === 'valid' ? 'Ver' : 'Agregar'}<ChevronUp aria-hidden="true" className={`h-4 w-4 transition-transform duration-200 ${isCouponOpen ? '' : 'rotate-180'}`} strokeWidth={2.5} /></span>
                      </div>
                    </button>

                    {isCouponOpen && (
                    <div id="checkout-coupon" className="mt-4">
                    {promoCodeState === 'valid' && promoCodeInfo ? (
                      <div className="space-y-3.5">
                        <div className="overflow-hidden rounded-2xl border border-red-200/70 bg-gradient-to-br from-red-50/90 via-white to-red-50/60">
                          <div className="flex items-start gap-3 border-b border-red-100/80 px-4 py-3.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-strong)] text-white shadow-[0_6px_14px_-4px_rgba(2,132,199,0.5)]">
                              <CircleCheck className="h-5 w-5" strokeWidth={2.5} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-bold text-neutral-900">
                                Cupón {promoCodeInfo.code} aplicado correctamente
                              </p>
                              <p className="mt-0.5 text-[11px] font-semibold text-[var(--accent-strong)]">
                                {promoCodeInfo.type === 'PERCENT' && `${promoCodeInfo.value}% de descuento`}
                                {promoCodeInfo.type === 'AMOUNT' && `-${formatCurrency(promoCodeInfo.value)} en tu pedido`}
                                {promoCodeInfo.type === 'FREE_DELIVERY' && 'Envío gratis en este pedido'}
                                {promoCodeInfo.type === 'FREE_PRODUCT' && `${promoCodeInfo.gift?.name || 'Producto gratis'} de regalo en este pedido`}
                              </p>
                            </div>
                          </div>
                          <div className="space-y-1.5 px-4 py-3.5 text-[12px]">
                            <div className="flex items-center justify-between">
                              <span className="text-neutral-500">Total sin cupón</span>
                              <span className="font-semibold text-neutral-900">{formatCurrency(orderTotal + promoCodeInfo.discount)}</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-neutral-500">Cupón {promoCodeInfo.code}</span>
                              <span className="font-bold text-[var(--accent-strong)]">-{formatCurrency(promoCodeInfo.discount)}</span>
                            </div>
                            {promoCodeInfo.description && (
                              <p className="pt-1 text-[11px] text-neutral-400">{promoCodeInfo.description}</p>
                            )}
                            <div className="mt-1.5 flex items-center justify-between rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-strong)] px-3.5 py-2.5 shadow-[0_8px_18px_-6px_rgba(2,132,199,0.5)]">
                              <span className="text-[11px] font-bold uppercase tracking-wide text-white/90">Nuevo total</span>
                              <span className="text-[15px] font-extrabold tracking-tight text-white">{formatCurrency(orderTotal)}</span>
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setCheckoutForm((current) => ({ ...current, promoCode: '' }));
                            setPromoCodeState('idle');
                            setPromoCodeInfo(null);
                            setIsCouponOpen(false);
                          }}
                          className="text-[11px] font-semibold text-neutral-400 underline-offset-2 hover:text-neutral-600 hover:underline"
                        >
                          Quitar cupón
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <div className="min-w-0 flex-1">
                          <Field
                            label="Código promocional"
                            value={checkoutForm.promoCode}
                            onChange={(value) => {
                              setCheckoutForm((current) => ({ ...current, promoCode: value.toUpperCase() }));
                              setPromoCodeState('idle');
                              setPromoCodeInfo(null);
                            }}
                            placeholder="Ej. VERANO10"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => void validatePromoCode()}
                          disabled={!checkoutForm.promoCode.trim() || promoCodeState === 'validating'}
                          className="inline-flex h-[46px] w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-neutral-950 px-4 text-sm font-bold text-white transition hover:bg-neutral-800 active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400 sm:mt-6 sm:w-auto"
                        >
                          {promoCodeState === 'validating' ? (
                            <Loader2 className="h-4 w-4 animate-spin text-white" />
                          ) : (
                            <Search className="h-4 w-4" />
                          )}
                          {promoCodeState === 'validating' ? 'Validando...' : 'Aplicar'}
                        </button>
                      </div>
                    )}
                    </div>
                    )}
                  </div>
                  </div>

                  {/* ── Columna derecha (desktop): PAGO Y DETALLES ── */}
                  <div className="space-y-4">
                  {/* ── PASO 3: PAGO Y DETALLES ── */}
                  <div className="rounded-[24px] border border-black/[0.06] bg-white p-4 shadow-[0_4px_20px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-neutral-900 sm:p-5">
                    <div className="mb-4 flex items-center justify-between border-b border-black/[0.05] pb-4 dark:border-white/10">
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-black text-white">3</span>
                        <div>
                          <h3 className="text-sm font-bold tracking-tight text-neutral-900 dark:text-neutral-100">Método de pago</h3>
                          <p className="mt-0.5 text-xs text-neutral-500 dark:text-zinc-400">Elige cómo quieres pagar</p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {/* Selector de Método de Pago */}
                      <div>
                        {(() => {
                          const accepted = getAcceptedPaymentMethods(restaurant);
                          const methods = [
                            ...(accepted.includes('CASH') ? [{ id: 'CASH' as const, label: 'Efectivo', Icon: DollarSign }] : []),
                            ...(cardEnabled && accepted.includes('CREDIT_CARD') ? [{ id: 'CREDIT_CARD' as const, label: 'Tarjeta', Icon: CreditCard }] : []),
                          ];
                          if (methods.length === 0) return null;
                          const activeIndex = methods.findIndex((method) => method.id === checkoutForm.paymentMethod);
                          return (
                            <div
                              role="group"
                              aria-label="Método de pago"
                              className="relative grid rounded-[18px] border border-black/[0.06] bg-neutral-100/90 p-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.05)] dark:border-white/[0.07] dark:bg-zinc-800/90"
                              style={{ gridTemplateColumns: `repeat(${methods.length}, minmax(0, 1fr))` }}
                            >
                              {activeIndex >= 0 && <span
                                aria-hidden="true"
                                className="pointer-events-none absolute bottom-1 left-1 top-1 rounded-[14px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.05),0_8px_18px_-8px_rgba(0,0,0,0.3)] ring-1 ring-black/[0.04] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-zinc-700 dark:ring-white/10"
                                style={{ width: `calc((100% - 0.5rem) / ${methods.length})`, transform: `translateX(${activeIndex * 100}%)` }}
                              />}
                              {methods.map(({ id, label, Icon }) => {
                                const active = checkoutForm.paymentMethod === id;
                                return (
                                  <button
                                    key={id}
                                    type="button"
                                    onClick={() => {
                                      cardCheckoutRequestRef.current += 1;
                                      setCheckoutForm((current) => ({ ...current, paymentMethod: id }));
                                    }}
                                    aria-pressed={active}
                                    className={`relative z-10 flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-[14px] px-3 text-[13px] font-semibold tracking-tight transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 ${
                                      active
                                        ? 'text-neutral-900 dark:text-white'
                                        : 'text-neutral-500 hover:text-neutral-800 dark:text-zinc-400 dark:hover:text-zinc-100'
                                    }`}
                                  >
                                    <Icon
                                      className={`h-4 w-4 shrink-0 transition-colors ${active ? 'text-[var(--accent)]' : 'text-neutral-400 dark:text-zinc-500'}`}
                                      strokeWidth={active ? 2 : 1.75}
                                      aria-hidden="true"
                                    />
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>
                      {checkoutForm.paymentMethod === 'CREDIT_CARD' && cardEnabled && token && (
                        <div className="space-y-3">
                          <SavedCardSelector apiBase={apiBase} token={token} selectedId={selectedSavedCard?.id ?? null}
                            onSelect={handleSavedCardSelect} onLoadingChange={setSavedCardsLoading} onAvailabilityChange={setSavedCardsAvailable} />
                          <p className="flex items-start gap-2 px-1 text-[11px] leading-relaxed text-neutral-500 dark:text-zinc-400">
                            <CreditCard className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {selectedSavedCard
                              ? 'Confirma tu tarjeta con el código de seguridad.'
                              : 'Datos protegidos por Mercado Pago.'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>





                  {/* Redundant login card transformed into a premium callout */}
                  {checkoutValidationMessage && !token && (
                    <div className="rounded-2xl border border-red-100 dark:border-red-500/30 bg-red-50/60 dark:bg-red-500/10 p-5 text-center shadow-sm animate-in fade-in duration-300">
                      <p className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                        ¿Listo para confirmar tu pedido?
                      </p>
                      <p className="text-xs text-neutral-500 dark:text-zinc-400 mt-1.5 leading-relaxed">
                        Inicia sesión o regístrate para que podamos guardar tus datos y procesar tu envío de inmediato.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowAuthModal(true)}
                        className="mt-4 inline-flex items-center justify-center rounded-xl bg-[var(--accent)] px-6 py-3 text-xs font-bold text-white shadow-md shadow-accent/25 transition-all hover:bg-[var(--accent)] hover:shadow-lg active:scale-95"
                      >
                        Iniciar sesión / Registrarse
                      </button>
                    </div>
                  )}
                  </div>
                  </div>
                </div>

                <div className="relative z-10 shrink-0 border-t border-black/[0.04] dark:border-white/10 bg-white/95 dark:bg-neutral-950/95 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl sm:px-5 shadow-[0_-12px_30px_-8px_rgba(0,0,0,0.08)]">
                  {/* Validation Warning Callout (Animated and Professional) */}
                  {checkoutValidationMessage && token && (
                    <div className="mb-3.5 flex justify-center animate-in slide-in-from-bottom-2 fade-in duration-300">
                      <div className="flex items-center gap-2 rounded-full border border-rose-200/60 bg-rose-50/80 px-3.5 py-1.5 text-[11px] font-medium text-rose-600 shadow-sm backdrop-blur-md">
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-rose-500/20"><AlertTriangle className="h-3 w-3 text-rose-500" strokeWidth={1.5} /></span>
                        <span>{checkoutValidationMessage}</span>
                      </div>
                    </div>
                  )}

                  {/* Buttons Row */}
                  {error && token && (
                    <div className="mb-3.5 flex justify-center animate-in slide-in-from-bottom-2 fade-in duration-300">
                      <div className="flex items-center gap-2 rounded-2xl border border-rose-200/60 bg-rose-50/80 px-3.5 py-2 text-[12px] font-medium text-rose-600 shadow-sm backdrop-blur-md">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-rose-500/20"><AlertTriangle className="h-3 w-3 text-rose-500" strokeWidth={1.5} /></span>
                        <span className="text-left">{error}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        closeCheckout();
                        setIsCartOpen(true);
                      }}
                      className="group flex items-center justify-center gap-1.5 rounded-2xl bg-neutral-100/80 px-4 py-3.5 text-sm font-semibold text-neutral-600 transition-all hover:bg-neutral-200/80 active:scale-[0.97] active-scale shrink-0 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-700/80"
                    >
                      <ChevronLeft className="h-4 w-4 text-neutral-500 transition-transform group-hover:-translate-x-0.5" strokeWidth={2.5} />
                      <span className="hidden sm:inline">Volver</span>
                    </button>
                    
                    {!token ? (
                      <button
                        type="button"
                        onClick={() => setShowAuthModal(true)}
                        className="group relative flex-1 overflow-hidden rounded-2xl bg-[var(--accent)] px-5 py-3.5 text-[15px] font-bold text-white shadow-[0_8px_20px_-6px_rgba(14,165,233,0.4)] transition-all hover:bg-[var(--accent-strong)] hover:shadow-[0_12px_24px_-8px_rgba(14,165,233,0.5)] active:scale-[0.97] active-scale"
                      >
                        <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-1000 group-hover:translate-x-full" />
                        <span className="relative flex items-center justify-center gap-2">
                          Iniciar sesión
                          <Check className="h-4 w-4 transition-transform group-hover:translate-x-0.5" strokeWidth={2.5} />
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (creatingOrder || openingCardPayment || (checkoutForm.paymentMethod === 'CREDIT_CARD' && savedCardsLoading)) return;
                          if (checkoutValidationMessage) {
                            setError(checkoutValidationMessage);
                            return;
                          }
                          // Con tarjeta no pasamos por /pedidos: abrimos el
                          // checkout de Mercado Pago, que hace de confirmación.
                          if (checkoutForm.paymentMethod === 'CREDIT_CARD') {
                            void startCardCheckout();
                            return;
                          }
                          // El modal de confirmación (cuenta regresiva) NO depende del
                          // permiso de notificaciones: debe aparecer SIEMPRE al confirmar,
                          // igual en web, PWA y app nativa.
                          openPreConfirm();
                        }}
                        disabled={creatingOrder || openingCardPayment || (checkoutForm.paymentMethod === 'CREDIT_CARD' && savedCardsLoading)}
                        aria-disabled={creatingOrder || openingCardPayment || Boolean(checkoutValidationMessage) || (checkoutForm.paymentMethod === 'CREDIT_CARD' && savedCardsLoading)}
                        className={`group relative flex-1 overflow-hidden rounded-2xl px-5 py-3.5 text-[15px] font-bold text-white transition-all active:scale-[0.97] active-scale ${
                          (checkoutValidationMessage && !creatingOrder) || (checkoutForm.paymentMethod === 'CREDIT_CARD' && savedCardsLoading)
                            ? 'bg-neutral-400 shadow-none'
                            : 'bg-[var(--accent)] shadow-[0_8px_20px_-6px_rgba(14,165,233,0.4)] hover:bg-[var(--accent-strong)] hover:shadow-[0_12px_24px_-8px_rgba(14,165,233,0.5)]'
                        }`}
                      >
                        <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-1000 group-hover:translate-x-full disabled:hidden" />
                        <span className="relative flex items-center justify-center gap-2">
                          {openingCardPayment ? 'Abriendo pago seguro…' : creatingOrder
                            ? 'Procesando...'
                             : checkoutForm.paymentMethod === 'CREDIT_CARD'
                               ? savedCardsLoading ? 'Cargando tarjetas…' : `Continuar con tarjeta • ${formatCurrency(orderTotal)}`
                              : `Confirmar • ${formatCurrency(orderTotal)}`}
                          {!creatingOrder && !openingCardPayment && !(checkoutForm.paymentMethod === 'CREDIT_CARD' && savedCardsLoading) && (
                            <Check className="h-4 w-4 transition-transform group-hover:translate-x-1" strokeWidth={2.5} />
                          )}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </section>
          </div>
        </div>

      {/* Pre-confirm Order Modal (estilo SaDeL) */}
      {isPreConfirmOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
          <button
            type="button"
            aria-label="Volver a revisar el pedido"
            className="absolute inset-0 bg-neutral-950/55 backdrop-blur-sm"
            onClick={clearPreConfirm}
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="pre-confirm-title"
            aria-describedby="pre-confirm-description"
            tabIndex={-1}
            className="relative flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-black/[0.06] bg-white shadow-[0_-24px_80px_rgba(15,15,15,0.28)] dark:border-white/10 dark:bg-neutral-950 sm:max-h-[min(88dvh,760px)] sm:rounded-[28px] animate-in slide-in-from-bottom-4 fade-in duration-300"
          >
            <div className="flex shrink-0 items-start gap-3.5 border-b border-black/[0.06] px-5 pb-4 pt-5 dark:border-white/10 sm:px-6">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)] ring-1 ring-[var(--accent-soft-strong)]">
                <ShoppingBag className="h-5 w-5" strokeWidth={1.9} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--accent-strong)]">Último paso</p>
                <h2 id="pre-confirm-title" className="mt-0.5 text-lg font-extrabold tracking-tight text-neutral-950 dark:text-neutral-50">Confirma tu pedido</h2>
                <p id="pre-confirm-description" className="mt-1 text-[12px] leading-relaxed text-neutral-500 dark:text-zinc-400">
                  Revisa los productos, la entrega y el total antes de enviarlo.
                </p>
              </div>
              <button
                type="button"
                onClick={clearPreConfirm}
                aria-label="Volver a revisar el pedido"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              >
                <X className="h-4 w-4" strokeWidth={2.2} />
              </button>
            </div>

            <div className="shrink-0 px-4 pt-4 sm:px-6">
              <div className="flex items-center gap-3.5 rounded-2xl border border-[var(--accent-soft-strong)] bg-[var(--accent-soft)] px-3.5 py-3 dark:bg-red-500/10">
                <div className="relative h-14 w-14 shrink-0" aria-hidden="true">
                  <svg className="h-14 w-14 -rotate-90 text-black/10 dark:text-white/15" viewBox="0 0 56 56">
                    <circle cx="28" cy="28" r="24" fill="none" stroke="currentColor" strokeWidth="4" />
                    <circle
                      cx="28" cy="28" r="24" fill="none"
                      stroke="var(--accent)" strokeWidth="4" strokeLinecap="round"
                      strokeDasharray={`${2 * Math.PI * 24}`}
                      strokeDashoffset={`${2 * Math.PI * 24 * (1 - preConfirmCountdown / 4)}`}
                      className="transition-[stroke-dashoffset] duration-1000 ease-linear"
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-[23px] font-extrabold tabular-nums text-neutral-950 dark:text-white">
                    {preConfirmCountdown}
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--accent-strong)]">
                    {preConfirmCountdown > 0 ? 'Envío automático en' : 'Preparando el envío'}
                  </p>
                  <p aria-live="polite" aria-atomic="true" className="mt-0.5 text-[15px] font-bold leading-snug text-neutral-950 dark:text-neutral-50">
                    {preConfirmCountdown > 0
                      ? `${preConfirmCountdown} ${preConfirmCountdown === 1 ? 'segundo' : 'segundos'}`
                      : 'Tu pedido se está enviando'}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-neutral-600 dark:text-zinc-400">
                    También puedes enviarlo ahora o volver a revisar.
                  </p>
                </div>
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
              <section className="rounded-2xl border border-black/[0.07] bg-white p-3.5 dark:border-white/10 dark:bg-zinc-900">
                <div className="flex items-start gap-3">
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${fulfillmentType === 'PICKUP' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-[var(--accent-soft)] text-[var(--accent-strong)]'}`}>
                    {fulfillmentType === 'PICKUP'
                      ? <Store className="h-[18px] w-[18px]" strokeWidth={1.9} />
                      : <MapPin className="h-[18px] w-[18px]" strokeWidth={1.9} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500 dark:text-zinc-400">
                      {fulfillmentType === 'PICKUP' ? 'Recoger en tienda' : 'Dirección de entrega'}
                    </p>
                    <p className="mt-1 text-[14px] font-bold leading-snug text-neutral-950 dark:text-neutral-50">
                      {fulfillmentType === 'PICKUP' ? restaurant?.name : `${checkoutForm.street} ${checkoutForm.number}`.trim() || 'Sin dirección'}
                    </p>
                    {fulfillmentType === 'PICKUP' ? (
                      restaurant?.address && <p className="mt-0.5 text-[12px] leading-relaxed text-neutral-600 dark:text-zinc-400">{restaurant.address}</p>
                    ) : (
                      <>
                        <p className="mt-0.5 text-[12px] leading-relaxed text-neutral-600 dark:text-zinc-400">
                          {[checkoutForm.neighborhood, checkoutForm.city, checkoutForm.state, checkoutForm.zipCode].filter(Boolean).join(', ')}
                        </p>
                        {checkoutForm.reference?.trim() && (
                          <p className="mt-1 text-[11px] leading-relaxed text-neutral-500 dark:text-zinc-400">
                            <span className="font-semibold text-neutral-700 dark:text-zinc-300">Referencia:</span> {checkoutForm.reference.trim()}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-black/[0.07] bg-white p-3.5 dark:border-white/10 dark:bg-zinc-900">
                <div className="mb-2.5 flex items-center justify-between gap-3">
                  <h3 className="text-[12px] font-bold text-neutral-900 dark:text-neutral-100">Productos</h3>
                  <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-[10px] font-semibold tabular-nums text-neutral-600 dark:bg-white/10 dark:text-zinc-300">
                    {totalProducts} {totalProducts === 1 ? 'artículo' : 'artículos'}
                  </span>
                </div>
                <div className="space-y-2">
                  {cart.map((item) => (
                    <div key={item.cartItemId} className="flex min-w-0 items-start gap-2.5 text-[12px] leading-snug">
                      {item.image ? <img src={item.image} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover bg-neutral-100 dark:bg-zinc-800" /> : <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-neutral-100 text-neutral-400 dark:bg-zinc-800"><ShoppingBag className="h-5 w-5" /></span>}
                      <span className="min-w-8 rounded-md bg-neutral-100 px-1.5 py-1 text-center text-[10px] font-bold tabular-nums text-neutral-700 dark:bg-white/10 dark:text-zinc-200">
                        {item.sellBy === 'WEIGHT' && item.weightG
                          ? `${(item.weightG / 1000).toFixed(2)} kg`
                          : `${item.quantity} ×`}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-neutral-800 dark:text-zinc-200">{item.name}</p>
                        {item.selectedOptions?.length ? (
                          <p className="mt-0.5 line-clamp-1 text-[10px] text-neutral-500 dark:text-zinc-400">
                            {item.selectedOptions.map((option) => option.name).join(' · ')}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section aria-label="Total y forma de pago" className="rounded-2xl bg-neutral-950 px-4 py-3.5 text-white shadow-[0_8px_24px_rgba(15,15,15,0.14)]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold text-neutral-300">Total del pedido</p>
                    <p className="mt-1 text-[28px] font-extrabold leading-none tracking-tight tabular-nums">{formatCurrency(orderTotal)}</p>
                  </div>
                  <span className="inline-flex max-w-[48%] items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1.5 text-right text-[10px] font-semibold leading-snug text-neutral-100">
                    {checkoutForm.paymentMethod === 'CASH' ? <Banknote className="h-3.5 w-3.5 shrink-0" /> : <CreditCard className="h-3.5 w-3.5 shrink-0" />}
                    {checkoutForm.paymentMethod === 'CASH'
                      ? fulfillmentType === 'PICKUP' ? 'Efectivo al recoger' : 'Efectivo al recibir'
                      : 'Tarjeta'}
                  </span>
                </div>
              </section>
            </div>

            <div className="shrink-0 border-t border-black/[0.06] bg-white/95 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl dark:border-white/10 dark:bg-neutral-950/95 sm:px-6">
              <div className="flex flex-col gap-2 sm:flex-row-reverse">
                <button
                  type="button"
                  onClick={commitPreOrder}
                  className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-5 py-3 text-[14px] font-bold text-white shadow-[0_8px_20px_-6px_rgba(14,165,233,0.42)] transition-colors hover:bg-[var(--accent-strong)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-neutral-950 sm:flex-1"
                >
                  <Check className="h-4 w-4" strokeWidth={2.6} />
                  Enviar pedido ahora
                </button>
                <button
                  type="button"
                  onClick={clearPreConfirm}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-neutral-200 bg-white px-5 py-3 text-[13px] font-semibold text-neutral-700 transition-colors hover:bg-neutral-50 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:focus-visible:ring-offset-neutral-950 sm:flex-1"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Volver a revisar
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Horario de atención */}
      {isHoursModalOpen && restaurant && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setIsHoursModalOpen(false)} />
          <div className="relative flex max-h-[92vh] w-full max-w-sm flex-col overflow-hidden rounded-t-[32px] bg-white dark:bg-neutral-950 shadow-[0_-24px_80px_rgba(15,15,15,0.35)] sm:rounded-[32px] animate-in slide-in-from-bottom-4 fade-in duration-300">
            {/* Drag handle */}
            <div className="flex justify-center pt-3">
              <div className="h-1.5 w-10 rounded-full bg-neutral-300 dark:bg-zinc-700" />
            </div>

            {/* Cabecera */}
            <div className="flex items-center gap-4 px-6 pb-4 pt-3">
              {restaurant.logo ? (
                <img
                  src={restaurant.logo}
                  alt={`Logo de ${restaurant.name}`}
                  className="h-12 w-12 shrink-0 rounded-2xl border border-black/5 object-cover shadow-sm"
                />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-neutral-100 text-neutral-400 dark:bg-zinc-800 dark:text-zinc-500">
                  <Clock className="h-6 w-6" strokeWidth={1.8} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Horario de atención</p>
                <h3 className="truncate text-lg font-extrabold tracking-tight text-neutral-950 dark:text-neutral-50">{restaurant.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsHoursModalOpen(false)}
                aria-label="Cerrar"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-700 active:scale-90 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" strokeWidth={2.5} />
              </button>
            </div>

            {/* Estado actual */}
            {(() => {
              const hours = restaurant.operatingHours;
              const hasHours = Array.isArray(hours) && hours.length > 0;
              const currentClose = hasHours ? getCurrentShiftClose(hours, new Date()) : null;
              return (
                <div className="px-6">
                  {hasHours ? (
                    <div className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 ${
                      restaurant.isOpen
                        ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                        : 'border-rose-200/70 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10'
                    }`}>
                      <span className="relative flex h-2 w-2 shrink-0">
                        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${restaurant.isOpen ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                        <span className={`relative inline-flex h-2 w-2 rounded-full ${restaurant.isOpen ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                      </span>
                      <p className={`text-[13px] font-bold leading-snug ${restaurant.isOpen ? 'text-emerald-800 dark:text-emerald-300' : 'text-rose-800 dark:text-rose-300'}`}>
                        {restaurant.isOpen
                          ? `Abierto ahora${currentClose ? ` · Cierra a las ${formatHour12(currentClose)}` : ''}`
                          : `Cerrado ahora${restaurant.nextOpenTime ? ` · Abre ${formatNextOpen(restaurant.nextOpenTime)}` : ''}`}
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5 rounded-2xl border border-sky-200/70 bg-sky-50 px-4 py-3 dark:border-sky-500/30 dark:bg-sky-500/10">
                      <Clock className="h-4 w-4 shrink-0 text-sky-600" strokeWidth={2} />
                      <p className="text-[13px] font-semibold leading-snug text-sky-800 dark:text-sky-300">
                        Este negocio no tiene un horario configurado; atiende en horario libre.
                      </p>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Semana */}
            {Array.isArray(restaurant.operatingHours) && restaurant.operatingHours.length > 0 && (
              <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-2 pt-4">
                <div className="overflow-hidden rounded-2xl border border-black/[0.05] bg-white dark:border-white/10 dark:bg-zinc-900">
                  {buildWeekSchedule(restaurant.operatingHours).map((row, idx) => {
                    const isToday = new Date().getDay() === row.dayOfWeek;
                    return (
                      <div
                        key={row.dayOfWeek}
                        className={`flex items-center justify-between gap-3 px-4 py-3 ${
                          idx > 0 ? 'border-t border-black/[0.04]' : ''
                        } ${isToday ? 'bg-[var(--menu-soft)] ring-1 ring-inset ring-black/[0.03]' : ''}`}
                      >
                        <div className="flex items-center gap-2.5">
                          {isToday && <span className="h-1.5 w-1.5 rounded-full bg-[var(--menu-accent)]" />}
                          <span className={`text-[13px] ${isToday ? 'font-black text-neutral-950' : 'font-semibold text-neutral-700'}`}>
                            {row.label}
                          </span>
                          {isToday && (
                            <span className="rounded-full bg-neutral-950 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
                              Hoy
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          {row.shifts.length === 0 ? (
                            <span className="text-[12px] font-medium text-neutral-400">Cerrado</span>
                          ) : (
                            <div className="flex flex-col items-end">
                              {row.shifts.map((s, i) => (
                                <span key={i} className={`text-[12px] font-semibold tabular-nums ${isToday ? 'text-neutral-950' : 'text-neutral-600'}`}>
                                  {formatHour12(s.openTime)} – {formatHour12(s.closeTime)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-3 text-center text-[11px] font-medium text-neutral-400">
                  Los horarios pueden variar en días festivos.
                </p>
              </div>
            )}

            {/* Acción */}
            <div className="border-t border-black/[0.05] px-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
              <button
                type="button"
                onClick={() => setIsHoursModalOpen(false)}
                className="w-full rounded-full bg-neutral-950 px-5 py-3.5 text-sm font-bold text-white transition hover:bg-neutral-800 active:scale-[0.98]"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Max Cash Limit Modal */}
      {showMaxCashModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" onClick={() => setShowMaxCashModal(false)}></div>
          <div className="relative w-full max-w-sm rounded-[32px] bg-white p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 text-3xl">
              <Banknote className="h-8 w-8 text-rose-500" strokeWidth={1.5} />
            </div>
            <h3 className="text-center text-xl font-bold tracking-tight text-neutral-900">
              Monto Excedido
            </h3>
            <p className="mt-3 text-center text-sm leading-relaxed text-neutral-600">
              Por seguridad de los repartidores, los pedidos mayores a <span className="font-semibold text-neutral-900">${restaurant?.maxCashOrder && restaurant.maxCashOrder > 0 ? restaurant.maxCashOrder : 500}</span> no pueden pagarse en efectivo.
            </p>
            <div className="mt-6 flex flex-col gap-3">
              {cardEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutForm((prev) => ({ ...prev, paymentMethod: 'CREDIT_CARD' }));
                    setShowMaxCashModal(false);
                  }}
                  className="w-full rounded-full bg-[var(--accent)] px-4 py-3.5 text-sm font-semibold text-white shadow-[0_8px_16px_rgba(135,206,235,0.25)] transition hover:bg-[var(--accent)] active:scale-[0.98] active-scale"
                >
                  Cambiar a Tarjeta
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowMaxCashModal(false)}
                className="w-full rounded-full px-4 py-3 text-sm font-semibold text-neutral-500 transition hover:bg-neutral-100 active:scale-[0.98] active-scale"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GPS Cash Error Modal */}
      {showGpsCashModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" onClick={() => setShowGpsCashModal(false)}></div>
          <div className="relative w-full max-w-sm rounded-[32px] bg-white p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 text-3xl">
              <MapPin className="h-8 w-8 text-rose-500" strokeWidth={1.5} />
            </div>
            <h3 className="text-center text-xl font-bold tracking-tight text-neutral-900">
              Ubicación no disponible
            </h3>
            <p className="mt-3 text-center text-sm leading-relaxed text-neutral-600">
              No pudimos acceder a tu GPS. Por políticas de seguridad, los pagos en <span className="font-semibold text-neutral-900">Efectivo</span> requieren ubicación precisa.
            </p>
            <p className="mt-2 text-center text-sm leading-relaxed text-neutral-600">
              {cardEnabled
                ? 'Puedes continuar tu pedido ahora mismo eligiendo Tarjeta; con tarjeta no necesitamos tu GPS.'
                : 'Este restaurante no tiene tarjeta habilitada. Activa tu ubicación para pagar en efectivo.'}
            </p>
            <div className="mt-6 flex flex-col gap-3">
              {cardEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutForm((prev) => ({ ...prev, paymentMethod: 'CREDIT_CARD' }));
                    setShowGpsCashModal(false);
                  }}
                  className="w-full rounded-full bg-[var(--accent)] px-4 py-3.5 text-sm font-semibold text-white shadow-[0_8px_16px_rgba(135,206,235,0.25)] transition hover:bg-[var(--accent)] active:scale-[0.98] active-scale"
                >
                  Cambiar a Tarjeta
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowGpsCashModal(false)}
                className="w-full rounded-full px-4 py-3 text-sm font-semibold text-neutral-500 transition hover:bg-neutral-100 active:scale-[0.98] active-scale"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delivery Error Modal */}
      {locationNotice && (
        <dialog ref={locationNoticeRef} className="wl-location-notice" aria-labelledby="wl-location-notice-title" aria-describedby="wl-location-notice-description" onClose={() => setLocationNotice(false)}>
          <span className="wl-location-notice-icon"><MapPin aria-hidden="true" /></span>
          <h2 id="wl-location-notice-title">Ubicación no disponible</h2>
          <p id="wl-location-notice-description">Busca tu dirección para continuar.</p>
          <button type="button" autoFocus onClick={() => locationNoticeRef.current?.close()}>Aceptar</button>
        </dialog>
      )}
      {deliveryErrorModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" onClick={() => setDeliveryErrorModal('')}></div>
          <div className="relative w-full max-w-sm rounded-[32px] bg-white p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 text-3xl">
              <MapPin className="h-8 w-8 text-rose-500" strokeWidth={1.5} />
            </div>
            <h3 className="text-center text-xl font-bold tracking-tight text-neutral-900">
              Pedido no disponible
            </h3>
            <p className="mt-3 text-center text-sm leading-relaxed text-neutral-600">
              {deliveryErrorModal}
            </p>
            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => setDeliveryErrorModal('')}
                className="w-full rounded-full bg-[var(--accent)] px-4 py-3.5 text-sm font-semibold text-white shadow-[0_8px_16px_rgba(135,206,235,0.25)] transition hover:bg-[var(--accent)] active:scale-[0.98] active-scale"
              >
                Aceptar
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="wl-catalog-shell mx-auto max-w-7xl px-4 pb-5 pt-0 md:px-6 md:pb-8 md:pt-0">

        {error ? (
          <div className="mt-5">
            <Callout tone="danger">{error}</Callout>
            <button
              type="button"
              onClick={() => setMenuReloadKey((k) => k + 1)}
              className="mt-3 min-h-11 rounded-full bg-[#bb0a0e] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#94070b]"
            >
              Reintentar
            </button>
          </div>
        ) : null}

        {loadingRestaurant ? (
          <div className="wl-menu-loading" role="status" aria-label="Cargando menú">
            <div className="wl-skeleton-banner animate-pulse" />
            <div className="wl-skeleton-categories">{[1,2,3,4].map(value => <div key={value} className="animate-pulse" />)}</div>
            <div className="wl-products-grid">{[1,2,3,4].map(value => <div key={value} className="wl-skeleton-product animate-pulse" />)}</div>
          </div>
        ) : restaurant ? (
          <div className={`wl-menu${restaurant.menuLayout === 'list' ? ' is-list-layout' : ''}`}>
            <MenuPromotions apiBase={apiBase} token={token} authReady={isAuthReady} initialBanners={initialBanners} viewerId={sessionUser?.id} allowModal={!isCheckoutOpen && !isCartOpen && !showAuthModal} />
            <div className="space-y-0">
              <section className="wl-restaurant-info" hidden>
                <div className="wl-hero-details relative px-4 pb-2 pt-0 text-sm text-neutral-600 md:px-6 md:pb-3 lg:px-7 lg:pt-5">
                  <div className="-mx-4 mt-3 flex min-w-0 flex-col gap-1.5 bg-[var(--menu-surface)] p-1.5 md:-mx-6 lg:mx-0 lg:flex-row lg:items-stretch lg:gap-0 lg:divide-x lg:divide-black/[0.06] lg:rounded-2xl lg:border lg:border-black/[0.06] lg:shadow-[0_6px_24px_rgba(15,23,42,0.06)] dark:divide-zinc-700 lg:dark:border-zinc-700/70 dark:bg-[var(--menu-surface-dark)]">
                    {/* Address */}
                    <div className="flex w-full min-w-0 flex-1 items-center gap-3 rounded-2xl bg-neutral-50 px-3 py-3 text-neutral-700 lg:bg-transparent lg:px-4 dark:bg-zinc-800/70 dark:text-zinc-200 lg:dark:bg-transparent">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/[0.04] bg-white text-neutral-500 shadow-sm dark:border-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.828 0l-4.243-4.243a8 8 0 1111.314 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                      </div>
                      <span className="min-w-0"><span className="block text-[10px] font-bold uppercase tracking-[0.1em] text-neutral-500 dark:text-zinc-400">Dirección</span><span className="mt-0.5 block break-words text-[13px] font-medium leading-5">{restaurant.address}</span></span>
                    </div>

                    {/* Stats Grid for Mobile / Flex for Desktop */}
                    <div className="flex w-full min-w-0 gap-1 lg:w-auto lg:gap-0">
                      <div className="flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-neutral-50 px-1 py-2 text-center lg:flex-none lg:rounded-none lg:bg-transparent lg:px-4 dark:bg-zinc-800/70 lg:dark:bg-transparent">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500 dark:text-zinc-400">Distancia</span>
                        <div className="flex items-center justify-center gap-1 text-[12px] font-semibold leading-4 text-neutral-800 dark:text-zinc-100">
                          <svg className="h-3 w-3 text-neutral-400 dark:text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                          </svg>
                          <span>{distanceKm ? `${distanceKm.toFixed(1)} km` : '-- km'}</span>
                        </div>
                      </div>
                      <div className="flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-neutral-50 px-1 py-2 text-center lg:flex-none lg:rounded-none lg:bg-transparent lg:px-4 dark:bg-zinc-800/70 lg:dark:bg-transparent">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500 dark:text-zinc-400">{isPickupOnly ? 'Servicio' : 'Envío'}</span>
                        <div className="flex items-center justify-center gap-1 text-[12px] font-semibold leading-4 text-neutral-800 dark:text-zinc-100">
                          {isPickupOnly ? (
                            <>
                              <ShoppingBag className="h-3 w-3 shrink-0 text-emerald-600" strokeWidth={2.5} />
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">Solo recoger en tienda</span>
                            </>
                          ) : (
                            <>
                              <svg className="h-3 w-3 text-neutral-400 dark:text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                              </svg>
                              <span>{formatDeliverySummary(deliveryFee)}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsHoursModalOpen(true)}
                        title="Ver horarios del negocio"
                        className="flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-neutral-50 px-1 py-2 text-center transition-colors hover:bg-neutral-100 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 lg:flex-none lg:rounded-none lg:bg-transparent lg:px-4 dark:bg-zinc-800/70 dark:hover:bg-zinc-700 lg:dark:bg-transparent"
                      >
                        <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500 dark:text-zinc-400">Estado</span>
                        <div className="flex items-center gap-1.5 text-[12px]">
                          <span className="relative flex h-2 w-2 shrink-0">
                            <span className={`relative inline-flex rounded-full h-2 w-2 ${restaurant.isOpen ? 'bg-emerald-500' : 'bg-red-500'}`}></span>
                          </span>
                          <span className={`font-bold ${restaurant.isOpen ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>{restaurant.isOpen ? 'Abierto' : 'Cerrado'}</span>
                        </div>
                      </button>
                      {(() => {
                         const accepted = getAcceptedPaymentMethods(restaurant);
                        const onlyCash = accepted.length === 1 && accepted[0] === 'CASH';
                        const onlyCard = accepted.length === 1 && accepted[0] === 'CREDIT_CARD';
                        if (!onlyCash && !onlyCard) return null;
                        return (
                          <div className="flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-neutral-50 px-1 py-2 text-center lg:flex-none lg:rounded-none lg:bg-transparent lg:px-4 dark:bg-zinc-800/70 lg:dark:bg-transparent">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500 dark:text-zinc-400">Pago</span>
                            <div className="flex min-w-0 items-center justify-center gap-1 break-words text-[12px] font-semibold leading-4 text-neutral-800 dark:text-zinc-100">
                              {onlyCash ? (
                                <>
                                  <svg className="h-3 w-3 text-neutral-400 dark:text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m-3-2.818l.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                  Efectivo
                                </>
                              ) : (
                                <>
                                  <CreditCard className="h-3 w-3 text-neutral-400 dark:text-zinc-500" strokeWidth={2} />
                                  Tarjeta
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {(() => {
                    const promos: { key: string; icon: 'delivery' | 'percent'; title: string; subtitle: string }[] = [];
                    if (
                      !isPickupOnly &&
                      restaurant.promoFreeDeliveryThreshold != null &&
                      restaurant.promoFreeDeliveryThreshold > 0
                    ) {
                      promos.push({
                        key: 'free-delivery',
                        icon: 'delivery',
                        title: 'Envío gratis',
                        subtitle: `En pedidos desde ${formatCurrency(restaurant.promoFreeDeliveryThreshold)}`,
                      });
                    }
                    if (
                      restaurant.promoMinOrderAmount != null &&
                      restaurant.promoMinOrderAmount > 0 &&
                      restaurant.promoMinOrderPercent != null &&
                      restaurant.promoMinOrderPercent > 0
                    ) {
                      promos.push({
                        key: 'min-order',
                        icon: 'percent',
                        title: `${restaurant.promoMinOrderPercent}% de descuento`,
                        subtitle: `Aplicado automáticamente en pedidos desde ${formatCurrency(restaurant.promoMinOrderAmount)}`,
                      });
                    }
                    if (!promos.length) return null;
                    return (
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        {promos.map((promo) => (
                          <div
                            key={promo.key}
                            className="flex items-center gap-2.5 rounded-full border border-sky-100 bg-gradient-to-br from-sky-50/90 to-blue-50/50 py-1.5 pl-2 pr-3.5 dark:border-sky-500/20 dark:from-sky-500/10 dark:to-blue-500/5"
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-[0_4px_10px_-2px_rgba(2,132,199,0.5)]">
                              {promo.icon === 'delivery' ? (
                                <span className="text-[13px] leading-none">🛵</span>
                              ) : (
                                <Tag className="h-4 w-4" strokeWidth={1.8} />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-[12px] font-bold text-neutral-900 dark:text-white">{promo.title}</p>
                              <p className="truncate text-[11px] font-medium text-neutral-500 dark:text-zinc-400">{promo.subtitle}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </section>

              {showDistanceNotice && restaurant && !restaurant.pickupOnly && typeof distanceKm === 'number' && distanceKm > (restaurant.deliveryRadius || 3) && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md px-4 py-6" onClick={() => setShowDistanceNotice(false)}>
                  <div
                    className="relative w-full max-w-sm rounded-[28px] border border-black/5 bg-white p-6 shadow-[0_24px_80px_rgba(15,15,15,0.25)] sm:p-7 dark:border-zinc-800 dark:bg-neutral-900"
                    onClick={(e) => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="distance-notice-title"
                    aria-describedby="distance-notice-description"
                  >
                    <button
                      type="button"
                      onClick={() => setShowDistanceNotice(false)}
                      className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      aria-label="Cerrar"
                    >
                      <X className="h-4 w-4" />
                    </button>

                    <div className="flex flex-col items-center text-center">
                      <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400">
                        <MapPin className="h-6 w-6" strokeWidth={2} />
                      </div>
                      <h3 id="distance-notice-title" className="text-xl font-bold tracking-tight text-neutral-900 dark:text-white">Fuera de la zona de entrega</h3>
                      <p id="distance-notice-description" className="mt-2 text-sm leading-relaxed text-neutral-500 dark:text-zinc-400">
                        Tu ubicación está fuera del alcance de entrega.
                      </p>
                    </div>

                    <div className="mt-5 grid grid-cols-2 rounded-2xl bg-neutral-50 p-4 text-center dark:bg-zinc-800/60">
                      <div className="border-r border-neutral-200 dark:border-zinc-700">
                        <p className="text-xs text-neutral-500 dark:text-zinc-400">Tu distancia</p>
                        <p className="mt-1 text-base font-bold text-neutral-900 dark:text-white">{distanceKm.toFixed(1)} km</p>
                      </div>
                      <div>
                        <p className="text-xs text-neutral-500 dark:text-zinc-400">Alcance máximo</p>
                        <p className="mt-1 text-base font-bold text-neutral-900 dark:text-white">{restaurant.deliveryRadius || 3} km</p>
                      </div>
                    </div>
                    <div className="mt-4 flex items-center gap-3 rounded-2xl border border-neutral-100 p-3.5 dark:border-zinc-800">
                      <Store className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
                      <p className="text-sm text-neutral-600 dark:text-zinc-300">También puedes <strong className="font-semibold text-neutral-900 dark:text-white">recoger en tienda</strong>.</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowDistanceNotice(false)}
                      className="mt-5 w-full rounded-2xl bg-neutral-900 py-3.5 text-sm font-bold text-white transition-all duration-200 hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 active:scale-[0.98] dark:bg-white dark:text-neutral-950 dark:hover:bg-zinc-200"
                    >
                      Ver menú
                    </button>
                  </div>
                </div>
              )}

              {!productSearchQuery.trim() && featuredProducts.length > 0 && <section id="wl-featured" className="wl-featured" aria-labelledby="wl-featured-title">
                <div className="wl-section-heading"><h2 id="wl-featured-title"><span className="wl-featured-heading-icon" aria-hidden="true"><BadgePercent /></span>Promociones del día</h2><span className="wl-category-product-count" aria-label={`${featuredProducts.length} productos en promoción`}>{featuredProducts.length} {featuredProducts.length === 1 ? 'producto' : 'productos'}</span></div>
                <div className="wl-featured-track">{featuredProducts.map(product => {
                  const promotion = featuredPromotion(product);
                  const productItems = cart.filter(item => item.productId === product.id);
                  const quantity = productItems.reduce((sum, item) => sum + item.quantity, 0);
                  const available = getProductAvailability(product).available;
                  return <article key={product.id} className="wl-featured-card">
                    <span className="wl-featured-image">
                      {product.image && <img src={product.image} alt="" loading="lazy" />}
                      {promotion.multi && promotion.badge && <span className="wl-featured-badge">{promotion.badge}</span>}
                    </span>
                    <span className="wl-featured-copy">
                      <strong>{product.name}</strong>
                      <span className="wl-featured-price-line">
                        <b className="wl-featured-new-price"><span className="sr-only">{promotion.hasDiscount ? 'Ahora ' : 'Precio unitario '}</span>{formatCurrency(promotion.current)}{promotion.unit}</b>
                        {promotion.hasDiscount && <span className="wl-featured-old-price"><span className="sr-only">Antes </span>{formatCurrency(promotion.normal)}{promotion.unit}</span>}
                      </span>
                      {promotion.multi
                        ? <small className="wl-featured-saving">Ahorras {formatCurrency((product.discountPrice ?? product.price) * ((product.promoBuyQuantity ?? 0) - (product.promoPayQuantity ?? 0)))}</small>
                        : promotion.hasDiscount && <small className="wl-featured-saving">Ahorras {formatCurrency(promotion.normal - promotion.current)}</small>}
                      {quantity > 0 ? (
                        <span className="wl-featured-quantity" aria-label={`${quantity} de ${product.name} en el carrito`}>
                          <button type="button" aria-label={productItems.length > 1 ? `Abrir carrito para quitar una variante de ${product.name}` : quantity === 1 ? `Eliminar ${product.name} del carrito` : `Quitar uno de ${product.name}`} disabled={!cartFlowReady} onClick={() => {
                            if (productItems.length > 1) setIsCartOpen(true);
                            else decreaseQuantityForProduct(product.id);
                          }}>{quantity === 1 ? <Trash2 aria-hidden="true" /> : <Minus aria-hidden="true" />}</button>
                          <span aria-live="polite">{quantity}</span>
                          <button type="button" aria-label={`Agregar otro ${product.name}`} disabled={!available || !cartFlowReady} onClick={() => addToCart(product)}><Plus aria-hidden="true" /></button>
                        </span>
                      ) : (
                        <button type="button" className="wl-featured-add" disabled={!available || !cartFlowReady} onClick={() => addToCart(product)}>
                          {available && <Plus aria-hidden="true" />} {available ? 'Agregar' : 'Agotado'}
                        </button>
                      )}
                    </span>
                  </article>;
                })}</div>
              </section>}
              <div ref={categorySearchRef} className="wl-menu-search">
                <div className="py-1">
                  <div className="relative w-full max-w-2xl mx-auto lg:mx-0">
                    <span className="pointer-events-none absolute left-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300"><Search aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={2} /></span>
                    <input
                      type="text"
                      placeholder="¿Qué se te antoja hoy?"
                      aria-label="Buscar productos en el menú"
                      value={productSearchQuery}
                      onChange={(e) => setProductSearchQuery(e.target.value)}
                      className="min-h-[52px] w-full rounded-full border border-neutral-200 bg-white py-2 pl-14 pr-12 text-base font-medium text-neutral-950 shadow-[0_4px_18px_rgba(23,23,23,0.05)] outline-none transition-colors placeholder:font-normal placeholder:text-neutral-500 focus:border-red-500 focus:ring-2 focus:ring-red-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-red-400 dark:focus:ring-red-950"
                    />
                    {productSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setProductSearchQuery('')}
                        className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-red-700 transition-colors hover:text-red-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 dark:text-red-300 dark:hover:text-red-100"
                        aria-label="Cerrar y limpiar búsqueda"
                        title="Cerrar búsqueda"
                      >
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/70"><X aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} /></span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {!productSearchQuery.trim() && menuTab === 'home' && <div className="wl-section-heading"><h2>Categorías</h2></div>}
              {!productSearchQuery.trim() && menuTab === 'home' && <>
                 <div ref={categoryNavRef} className="wl-menu-nav wl-reference-categories">
                  <div
                    className="wl-category-scroll flex overflow-x-auto px-4 pb-0.5 md:px-6 lg:px-6"
                  >
                    <div className="flex min-w-max gap-1.5 mx-auto sm:gap-2">
                      {restaurant.categories.filter(category => category.id !== '__promotions__').map((category) => {
                        const isActive = activeCategory === category.id;
                        return (
                          <button
                            type="button"
                            key={category.id}
                            data-category-id={category.id}
                            onClick={() => scrollToCategory(category.id)}
                            aria-current={isActive ? 'true' : undefined}
                            className="wl-category-tab"
                          >
                            <span className={`wl-category-tab-name${/\s/.test(category.name.trim()) ? '' : ' is-single-word'}`} title={category.name}>{category.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>}

              {!restaurant.categories.length && <p className="wl-content-empty">Estamos preparando el menú. Vuelve pronto para consultar los productos disponibles.</p>}
              {productSearchQuery.trim() ? (
                searchResults.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-neutral-100">
                      <Search className="h-7 w-7 text-neutral-400" strokeWidth={1.8} />
                    </div>
                    <p className="text-lg font-semibold text-neutral-700">Sin resultados</p>
                    <p className="mt-1 text-sm text-neutral-500">No encontramos productos que coincidan con tu búsqueda.</p>
                    <button
                      type="button"
                      onClick={() => setProductSearchQuery('')}
                      className="mt-4 rounded-full bg-neutral-100 px-6 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-200"
                    >
                      Limpiar búsqueda
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-200 dark:divide-zinc-800" aria-label="Resultados de búsqueda">
                    {searchResults.map((product) => {
                      const quantity = getCartQuantity(product.id);
                      const availability = getProductAvailability(product);
                      return (
                        <article id={product.id} key={product.id} data-wl-product className="py-4">
                          <div className="flex gap-3 sm:gap-4">
                            <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl sm:h-24 sm:w-24">
                              {product.image ? (
                                <ProductImage product={product} />
                              ) : (
                                <div className="wl-product-placeholder"><Drumstick aria-hidden="true" /><span>Sin fotografía</span></div>
                              )}
                            </div>
                            <div className="flex min-w-0 flex-1 flex-col justify-between">
                              <div>
                                <h3 className="text-base font-semibold text-neutral-950 dark:text-white">{product.name}</h3>
                                {product.description && <button type="button" className="wl-product-description-trigger mt-0.5 text-sm text-neutral-500 dark:text-zinc-400" onClick={() => openProductPreview(product)} aria-label={`Ver detalle de ${product.name}`}><span className="line-clamp-2 leading-snug">{product.description}</span></button>}
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-3">
                                {product.discountPrice ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-lg font-bold text-neutral-950 dark:text-white">{formatCurrency(product.discountPrice)}</span>
                                    <span className="text-xs text-neutral-400 line-through dark:text-zinc-500">{formatCurrency(product.price)}</span>
                                  </div>
                                ) : (
                                  <span className="text-lg font-bold text-neutral-950 dark:text-white">{formatCurrency(product.price)}</span>
                                )}
                                {quantity > 0 ? (
                                  <div className="flex items-center gap-0.5 rounded-full border border-black/[0.06] bg-neutral-50 p-0.5 dark:border-zinc-700 dark:bg-neutral-800">
                                    <button type="button" aria-label={`Quitar una unidad de ${product.name}`} onClick={() => { if (product.optionGroups?.length) { decreaseQuantityForProduct(product.id); } else { updateCartItem(product.id, { quantity: quantity - 1 }); } }} className="flex h-11 w-11 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 dark:text-zinc-300 dark:hover:bg-zinc-700">
                                      {quantity === 1 ? (
                                        <Trash2 className="h-3 w-3 text-red-500" />
                                      ) : (
                                        <Minus className="h-3 w-3" strokeWidth={2.5} />
                                      )}
                                    </button>
                                    <span className="flex h-7 w-7 items-center justify-center text-xs font-bold text-neutral-900 dark:text-white">{quantity}</span>
                                    <button type="button" aria-label={`Agregar una unidad de ${product.name}`} onClick={() => addToCart(product)} disabled={!availability.available || (availability.tracked && quantity >= availability.maxQty)} className="flex h-11 w-11 items-center justify-center rounded-full text-neutral-500 transition-all hover:bg-white active:scale-90 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700">
                                      <Plus className="h-3 w-3" strokeWidth={2.5} />
                                    </button>
                                  </div>
                                ) : (
                                  <button type="button" aria-label={`Agregar ${product.name} al carrito`} onClick={() => addToCart(product)} disabled={!availability.available} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400">
                                    <CartIcon aria-hidden="true" className="h-4 w-4" />Agregar
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )
              ) : <MenuCategories categories={restaurant.categories} businessType={restaurant.businessType} menuLayout={restaurant.menuLayout === 'list' ? 'list' : 'cards'} menuTab={menuTab} categorySectionRefs={categorySectionRefs} mounted={mounted && cartFlowReady} restaurantId={urlParams.restaurantId} carouselIndexMap={carouselIndexMap} setCarouselIndexMap={setCarouselIndexMap} addToCart={addToCart} openProductPreview={openProductPreview} decreaseQuantityForProduct={decreaseQuantityForProduct} updateCartItem={updateCartItem} />}
            </div>
          </div>
        ) : error ? null : (
          <div className="mt-8">
            <EmptyState text="No encontramos este restaurante." />
          </div>
        )}

        {restaurant && (
          <div className="wl-social-footer">
            <p className="wl-social-title">
              Síguenos en nuestras redes sociales
            </p>
            <div className="wl-social-links">
              {restaurant.instagram && (
                <a
                  href={restaurant.instagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#f58529] via-[#dd2a7b] to-[#8134af] text-white transition duration-200 hover:scale-105 hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#dd2a7b]"
                  aria-label="Instagram"
                >
                  <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>
                </a>
              )}
              {restaurant.facebook && (
                <a
                  href={restaurant.facebook}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1877F2] text-white transition duration-200 hover:scale-105 hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1877F2]"
                  aria-label="Facebook"
                >
                  <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>
                </a>
              )}
              {restaurant.tiktok && (
                <a
                  href={restaurant.tiktok}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#010101] text-white transition duration-200 hover:scale-105 hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
                  aria-label="TikTok"
                >
                  <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg>
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal de Detalle de Pedido */}
      {isDetailModalOpen && selectedOrderId && activeOrderDetailsMap[selectedOrderId] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/60 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm sm:py-6">
          <div role="dialog" aria-modal="true" aria-labelledby="order-detail-title" className="relative h-fit max-h-full w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-[28px] bg-[#faf9f8] shadow-[0_30px_100px_rgba(0,0,0,0.25)] no-scrollbar">
            {/* Encabezado Fijo con Botón de Cierre */}
            <div className="sticky top-0 z-10 flex items-center justify-between bg-[#faf9f8]/95 backdrop-blur-md px-5 sm:px-6 py-4 border-b border-black/5">
              <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-600">Tu pedido</p><h3 id="order-detail-title" className="text-lg font-bold tracking-tight text-neutral-950">Detalles del pedido</h3></div>
              <button
                type="button"
                onClick={() => setIsDetailModalOpen(false)}
                aria-label="Cerrar detalles del pedido"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-neutral-600 shadow-sm ring-1 ring-black/5 transition hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
                </svg>
              </button>
            </div>

            <div className="px-4 sm:px-6 py-5 space-y-4">
              <div className="space-y-4">
                {/* Header del Restaurante */}
                <div className="flex items-center gap-4 rounded-[22px] border border-white bg-gradient-to-r from-red-50/80 to-white p-4 shadow-[0_4px_18px_rgba(0,0,0,0.04)]">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-neutral-950 shadow-lg shadow-neutral-900/10">
                    <span className="text-lg font-black tracking-tight text-white">
                      {activeOrderDetailsMap[selectedOrderId].restaurant.name.substring(0, 2).toUpperCase()}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1"><h2 className="truncate text-lg font-bold tracking-tight text-neutral-950">{activeOrderDetailsMap[selectedOrderId].restaurant.name}</h2>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                    {formatDate(activeOrderDetailsMap[selectedOrderId].createdAt)} 
                    <span className="h-1 w-1 rounded-full bg-neutral-300"></span> 
                    Ref #{(activeOrderDetailsMap[selectedOrderId] as any).dailyCounter || '...'}
                  </p>
                  <div className="mt-2">
                    <StatusBadge status={activeOrderDetailsMap[selectedOrderId].status} businessType={activeOrderDetailsMap[selectedOrderId].restaurant?.businessType} />
                  </div>
                  </div>
                </div>

                {/* Entrega programada */}
                {activeOrderDetailsMap[selectedOrderId].scheduledDeliveryAt && (
                  <div className={`flex items-center gap-3 p-4 rounded-2xl border shadow-sm ${activeOrderDetailsMap[selectedOrderId].scheduledDeliveryCustomerAcceptedAt ? 'bg-emerald-50 border-emerald-100' : 'bg-amber-50 border-amber-100'}`}>
                    <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white ${activeOrderDetailsMap[selectedOrderId].scheduledDeliveryCustomerAcceptedAt ? 'bg-emerald-600' : 'bg-amber-500'}`}>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <circle cx="12" cy="12" r="8" strokeWidth={2} />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 7v5l3 3" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <p className={`text-[10px] font-bold uppercase tracking-widest ${activeOrderDetailsMap[selectedOrderId].scheduledDeliveryCustomerAcceptedAt ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {activeOrderDetailsMap[selectedOrderId].scheduledDeliveryCustomerAcceptedAt ? 'Entrega programada' : 'Fecha programada'}
                      </p>
                      <p className="text-sm font-black text-neutral-900 leading-snug">
                        {new Date(activeOrderDetailsMap[selectedOrderId].scheduledDeliveryAt!).toLocaleDateString('es-MX', {
                          weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
                        })}
                      </p>
                      <p className="text-sm font-bold text-neutral-600">
                        {new Date(activeOrderDetailsMap[selectedOrderId].scheduledDeliveryAt!).toLocaleTimeString('es-MX', {
                          hour: '2-digit', minute: '2-digit'
                        })}
                      </p>
                    </div>
                  </div>
                )}

                {/* Mensaje de Smart Stacking */}
                {(activeOrderDetailsMap[selectedOrderId] as any).isSecondInRoute && (
                  <div className="flex items-center gap-3 p-4 bg-blue-50 rounded-2xl border border-blue-100 text-blue-800 text-sm">
                    <span className="text-xl"><svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349m-16.5 11.65V9.35m0 0a3.001 3.001 0 003.75-.615A2.993 2.993 0 009.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 002.25 1.016c.896 0 1.7-.393 2.25-1.016a3.001 3.001 0 003.75.614m-16.5 0a3.004 3.004 0 01-.621-4.72L4.318 3.44A1.5 1.5 0 015.378 3h13.243a1.5 1.5 0 011.06.44l1.19 1.189a3 3 0 01-.621 4.72m-13.5 8.65h3.75a.75.75 0 00.75-.75V13.5a.75.75 0 00-.75-.75H6.75a.75.75 0 00-.75.75v3.75c0 .415.336.75.75.75z" /></svg></span>
                    <p className="font-medium">
                      Tu repartidor está entregando un pedido cercano en tu ruta. ¡Llegará pronto!
                    </p>
                  </div>
                )}

                {/* Sin repartidor disponible: informar proactivamente */}
                {(() => {
                  const orderDetail = activeOrderDetailsMap[selectedOrderId];
                  if (orderDetail?.noDriversAvailable && orderDetail.status === 'READY') {
                    return (
                      <div className="flex items-start gap-3 p-4 rounded-2xl border border-amber-300 bg-amber-50/80 shadow-sm">
                        <span className="relative flex h-3 w-3 mt-1 shrink-0">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-amber-600">Buscando repartidor</p>
                          <p className="text-sm font-bold text-neutral-900">
                            Todavía no hay un repartidor disponible para tu pedido.
                          </p>
                          <p className="text-xs text-neutral-600 mt-1 leading-snug">
                            Estamos trabajando para asignarlo lo antes posible. No canceles tu pedido, llegará.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(selectedOrderId);
                              setIsChatOpen(true);
                              setIsDetailModalOpen(false);
                              void loadChatMessages(selectedOrderId);
                            }}
                            className="mt-3 w-full flex items-center justify-center gap-2 rounded-full bg-amber-500 hover:bg-amber-600 py-2.5 text-xs font-bold text-white shadow-sm transition-all active:scale-[0.97]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Contactar al negocio
                          </button>
                        </div>
                      </div>
                    );
                  }
                  return null;
                })()}

                {/* ETA — se muestra mientras el pedido no ha terminado */}
                {(() => {
                  const orderDetail = activeOrderDetailsMap[selectedOrderId];
                  const delayState = computeDelayState(orderDetail, Date.now());
                  if (delayState.isDelayed && delayState.referenceTime) {
                    return (
                      <div className="flex items-start gap-3 p-4 rounded-[20px] border border-orange-100 bg-gradient-to-r from-orange-50 to-red-50">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-100 text-red-600">
                          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                          </svg>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-red-600">Va con retraso</p>
                          <p className="text-sm font-bold text-red-800">
                            Lleva {formatOverdueMinutes(delayState.minutesOverdue)} de retraso
                          </p>
                          <p className="text-xs text-neutral-600 mt-1 leading-snug">
                            {delayState.level === 3
                              ? 'Lo sentimos mucho. Estamos trabajando para que llegue lo antes posible.'
                              : 'Estamos trabajando en tu pedido. Gracias por tu paciencia.'}
                          </p>
                          {delayState.isScheduled && (
                            <p className="text-[11px] text-neutral-400 line-through mt-1">
                              Programada: {new Date(delayState.referenceTime).toLocaleDateString('es-MX', {
                                weekday: 'long', day: 'numeric', month: 'long'
                              })} ·{' '}
                              {new Date(delayState.referenceTime).toLocaleTimeString('es-MX', {
                                hour: '2-digit', minute: '2-digit'
                              })}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(selectedOrderId);
                              setIsChatOpen(true);
                              setIsDetailModalOpen(false);
                              void loadChatMessages(selectedOrderId);
                            }}
                            className="mt-3 inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-b from-red-500 to-red-700 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-red-200 transition-all hover:from-red-600 active:scale-[0.97]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Contactar al negocio
                          </button>
                        </div>
                      </div>
                    );
                  }
                  const etaText = formatEstimatedArrivalMinutes(
                    orderDetail.estimatedDeliveryTime,
                    orderDetail.status,
                    Date.now(),
                    orderDetail.restaurant?.businessType,
                    orderDetail.fulfillmentType
                  );
                  if (!etaText) return null;
                  return (
                    <div className="flex items-center gap-3 p-4 bg-white rounded-2xl border border-black/5 shadow-sm">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-white">
                        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <circle cx="12" cy="12" r="8.5" />
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 7.5V12l3 2" />
                        </svg>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Tiempo estimado</p>
                        <p className="text-sm font-bold text-neutral-900">{etaText}</p>
                      </div>
                    </div>
                  );
                })()}

                {/* Ticket unificado */}
                <div className="bg-white rounded-[22px] border border-neutral-100 shadow-[0_4px_18px_rgba(0,0,0,0.04)] p-5 space-y-5">
                  <div className="space-y-4">
                    <p className="text-sm font-bold text-neutral-950">Resumen del pedido</p>
                    <div className="space-y-4">
                      {activeOrderDetailsMap[selectedOrderId].items.map((item) => (
                        <div key={item.id} className="text-sm">
                          <div className="flex items-start gap-3">
                            <div className="relative shrink-0">
                              <OrderSummaryItemImage image={item.product.image} />
                              <span className="absolute -bottom-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-950 px-1 text-[10px] font-black leading-none text-white ring-2 ring-white dark:bg-white dark:text-neutral-950 dark:ring-neutral-900">
                                {item.quantity}×
                              </span>
                            </div>
                            <div className="min-w-0 flex-1 pt-0.5">
                              <p className="font-medium text-neutral-900 dark:text-neutral-100">{item.product.name}</p>
                              {item.sellBy === 'WEIGHT' && item.weightG && (
                                <p className="text-xs text-neutral-500 mt-0.5">
                                  {item.weightG >= 1000 ? `${item.weightG / 1000}kg` : `${item.weightG}g`} · {formatCurrency(item.unitPrice || 0)}/kg
                                </p>
                              )}
                              {item.specialInstructions && (
                                <p className="text-xs text-neutral-500 mt-1">
                                  Nota: "{item.specialInstructions}"
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-dashed border-neutral-200 pt-5 space-y-3 text-sm dark:border-zinc-700">
                    <div className="flex justify-between text-neutral-600">
                      <p>Subtotal</p>
                      <p className="font-medium text-neutral-900">{formatCurrency(activeOrderDetailsMap[selectedOrderId].subtotal)}</p>
                    </div>
                    <div className="flex justify-between text-neutral-600">
                      <p>Costo de envío</p>
                      <p className="font-medium text-neutral-900">{formatCurrency(activeOrderDetailsMap[selectedOrderId].deliveryFee)}</p>
                    </div>
                    {Number(activeOrderDetailsMap[selectedOrderId].serviceFee || 0) > 0 && <div className="flex justify-between text-neutral-600">
                      <p>Tarifa de servicio</p>
                      <p className="font-medium text-neutral-900">{formatCurrency(activeOrderDetailsMap[selectedOrderId].serviceFee)}</p>
                    </div>}
                    {Number(activeOrderDetailsMap[selectedOrderId].promoDiscountAmount || 0) > 0 && (
                      <div className="flex justify-between text-sky-700">
                        <p>Descuento{activeOrderDetailsMap[selectedOrderId].promoCode ? ` (${activeOrderDetailsMap[selectedOrderId].promoCode})` : ''}</p>
                        <p className="font-bold text-sky-700">-{formatCurrency(Number(activeOrderDetailsMap[selectedOrderId].promoDiscountAmount))}</p>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-neutral-950 text-lg pt-4 border-t border-dashed border-neutral-200 mt-4">
                      <p>Total a pagar</p>
                      <p className="text-red-700">{formatCurrency(activeOrderDetailsMap[selectedOrderId].totalAmount)}</p>
                    </div>
                  </div>
                </div>

                {activeOrderDetailsMap[selectedOrderId].fulfillmentType === 'PICKUP' ? (
                  /* Datos de Recolección */
                  <div className="bg-white rounded-[22px] border border-neutral-100 shadow-[0_4px_18px_rgba(0,0,0,0.04)] p-5 space-y-4">
                    <p className="text-sm font-bold text-neutral-950">Recolección y pago</p>
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 shrink-0">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
                      </div>
                      <div className="text-sm">
                        <p className="font-medium text-neutral-900">{activeOrderDetailsMap[selectedOrderId].restaurant.name}</p>
                        <p className="text-xs text-neutral-500">{activeOrderDetailsMap[selectedOrderId].restaurant.address}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-neutral-100 text-neutral-600 shrink-0">
                        <Mail className="w-4 h-4" />
                      </div>
                      <div className="text-sm">
                        <p className="font-medium text-neutral-900">{formatPaymentMethodLabel(activeOrderDetailsMap[selectedOrderId].paymentMethod)}</p>
                        <p className="text-xs text-neutral-500">{activeOrderDetailsMap[selectedOrderId].paymentStatus === 'PENDING' ? 'Pago pendiente' : activeOrderDetailsMap[selectedOrderId].paymentStatus === 'PAID' ? 'Pagado' : activeOrderDetailsMap[selectedOrderId].paymentStatus}</p>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Datos de Entrega */
                  <div className="bg-white rounded-[22px] border border-neutral-100 shadow-[0_4px_18px_rgba(0,0,0,0.04)] p-5 space-y-4">
                    <p className="text-sm font-bold text-neutral-950">Entrega y pago</p>
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 shrink-0">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
                      </div>
                      <div className="text-sm">
                        <p className="font-medium text-neutral-900">{buildDetailAddressLabel(activeOrderDetailsMap[selectedOrderId].address)}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-neutral-100 text-neutral-600 shrink-0">
                        <Mail className="w-4 h-4" />
                      </div>
                      <div className="text-sm">
                        <p className="font-medium text-neutral-900">{formatPaymentMethodLabel(activeOrderDetailsMap[selectedOrderId].paymentMethod)}</p>
                        <p className="text-xs text-neutral-500">{activeOrderDetailsMap[selectedOrderId].paymentStatus === 'PENDING' ? 'Pago pendiente' : activeOrderDetailsMap[selectedOrderId].paymentStatus === 'PAID' ? 'Pagado' : activeOrderDetailsMap[selectedOrderId].paymentStatus}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* deliveryPin (o handoverPin como fallback para pedidos previos) — solo delivery */}
                {activeOrderDetailsMap[selectedOrderId].fulfillmentType !== 'PICKUP' && (activeOrderDetailsMap[selectedOrderId].deliveryPin || activeOrderDetailsMap[selectedOrderId].handoverPin) && ['READY', 'PICKED_UP', 'IN_TRANSIT'].includes(activeOrderDetailsMap[selectedOrderId].status) && (
                  <div className="flex flex-col items-center justify-center p-5 bg-indigo-50/50 dark:bg-indigo-950/15 rounded-3xl border border-indigo-100/50 dark:border-indigo-900/30 shadow-sm text-center">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Código de entrega</p>
                    <p className="mt-2 text-4xl font-black tracking-[0.25em] text-indigo-950 dark:text-indigo-200 font-mono pl-[0.25em]">
                      {activeOrderDetailsMap[selectedOrderId].deliveryPin || activeOrderDetailsMap[selectedOrderId].handoverPin}
                    </p>
                    <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">Proporciona este código al repartidor al recibir tu pedido.</p>
                  </div>
                )}

                {/* Notas del pedido */}
                {activeOrderDetailsMap[selectedOrderId].notes && (
                  <div className="border-t border-black/[0.05] pt-4 space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-neutral-400">Notas del pedido</p>
                    <p className="text-sm text-neutral-600 bg-neutral-50 p-3 rounded-lg">
                      "{activeOrderDetailsMap[selectedOrderId].notes}"
                    </p>
                  </div>
                )}

                {['PENDING', 'CONFIRMED', 'PREPARING'].includes(activeOrderDetailsMap[selectedOrderId].status) && (
                  <div className="border-t border-black/[0.05] pt-4 dark:border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        setIsChatOpen(true);
                        setIsDetailModalOpen(false);
                        setChatInput((current) => current.trim() ? current : 'Hola, quiero cancelar mi pedido.');
                        void loadChatMessages(selectedOrderId);
                      }}
                      className="flex w-full items-center gap-3 rounded-2xl border border-black/5 bg-neutral-50 px-4 py-3 text-left transition hover:bg-neutral-100 active:scale-[0.99] dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.07]"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-neutral-700 shadow-sm dark:bg-zinc-800 dark:text-zinc-200">
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-neutral-900 dark:text-white">¿Necesitas cancelar tu pedido?</span>
                        <span className="mt-0.5 block text-xs text-neutral-500 dark:text-zinc-400">Escríbenos por el chat y el restaurante lo revisa.</span>
                      </span>
                      <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {isChatOpen && selectedOrderId && activeOrderDetailsMap[selectedOrderId] && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-sm animate-fade-in" onClick={() => setIsChatOpen(false)}>
          <div
            className="w-full max-w-md bg-white/95 backdrop-blur-md h-full flex flex-col shadow-2xl border-l border-neutral-200 animate-slide-left"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4 border-b border-neutral-100 flex items-center justify-between bg-accent-soft/50">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--accent)] flex items-center justify-center text-white font-bold shadow-md shadow-sky-200">
                  {activeOrderDetailsMap[selectedOrderId].restaurant.name.substring(0, 2).toUpperCase()}
                </div>
                <div>
                  <h4 className="font-bold text-neutral-900 leading-tight">{activeOrderDetailsMap[selectedOrderId].restaurant.name}</h4>
                  <p className="text-xs text-neutral-500">Soporte y chat de pedido</p>
                </div>
              </div>
              <button
                className="p-2 hover:bg-neutral-100 rounded-full transition-colors"
                onClick={() => setIsChatOpen(false)}
              >
                <X className="w-6 h-6 text-neutral-500" />
              </button>
            </div>

            {/* Feed de Mensajes */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-neutral-50/50">
              {loadingChat ? (
                <div className="h-full flex items-center justify-center text-neutral-500">
                  <p role="status" className="py-6 text-center text-sm text-neutral-500 dark:text-zinc-400">Cargando chat…</p>
                </div>
              ) : chatMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-neutral-400">
                  <span className="text-4xl mb-3">💬</span>
                  <p className="font-semibold text-neutral-700">¡Inicia la conversación!</p>
                  <p className="text-xs mt-1 max-w-xs">Escribe si tienes dudas sobre tu pedido, dirección o algún inconveniente.</p>
                </div>
              ) : (
                chatMessages.map((msg: any) => {
                  const isMe = msg.senderRole === 'CUSTOMER';
                  return (
                    <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-[15px] shadow-sm ${
                          isMe
                            ? 'bg-[var(--accent)] text-white rounded-br-sm'
                            : 'bg-white border border-neutral-100 text-neutral-800 rounded-bl-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap leading-snug">{msg.content}</p>
                      </div>
                      <span className="text-[10px] text-neutral-400 mt-1.5 px-1 font-medium">
                        {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  );
                })
              )}
              <div ref={chatBottomRef} />
            </div>

            {/* Chat Input */}
            <div className="p-4 border-t border-black/5 bg-white">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendChatMessage();
                }}
                className="flex items-end gap-2"
              >
                <textarea
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Escribe un mensaje..."
                  className="flex-1 max-h-32 min-h-[44px] rounded-2xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-sky-1000 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-1000/10 transition-all resize-none"
                  rows={1}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void sendChatMessage();
                    }
                  }}
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || sendingChatMessage}
                  aria-label="Enviar mensaje"
                  className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white transition hover:bg-[var(--accent)] active:scale-95 active-scale disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-sky-200"
                >
                  {sendingChatMessage ? (
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M22 2 11 13m11-11-7 20-4-9-9-4Z" />
                    </svg>
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {displayCartCount > 0 && !isCartOpen && !isCheckoutOpen && !customizingProduct && !showAuthModal && (
        <div className="wl-floating-cart">
          <button type="button" onClick={() => setIsCartOpen(true)}
            aria-label={`Ver carrito, ${displayCartCount} ${displayCartCount === 1 ? 'producto' : 'productos'}, subtotal ${formatCurrency(effectiveSubtotal)}`}>
            <span className="wl-floating-cart-count" aria-hidden="true">{displayCartCount > 99 ? '99+' : displayCartCount}</span>
            <span className="wl-floating-cart-label">Ver carrito</span>
            <span className="wl-floating-cart-total"><small>Subtotal</small><strong>{formatCurrency(effectiveSubtotal)}</strong></span>
            <ChevronRight className="wl-floating-cart-arrow" aria-hidden="true" />
          </button>
        </div>
      )}

      {toastMsg ? (
        <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-2xl border px-5 py-3 text-sm shadow-[0_4px_16px_rgba(0,0,0,0.08)] flex items-center gap-2 ${
          toastType === 'error'
            ? 'border-red-200 bg-red-50 text-red-700'
            : 'border-emerald-100 bg-emerald-50 text-emerald-700'
        }`}>
          {toastType === 'error' ? (
            <AlertTriangle className="h-4 w-4 text-red-500" />
          ) : (
            <Check className="h-4 w-4 text-emerald-500" />
          )}
          <span className="font-medium">{toastMsg}</span>
        </div>
      ) : null}

      {/* Feedback profesional del cupón (modal auto-cierra a los 2s) */}
      {couponFeedback && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 px-4 backdrop-blur-[2px] animate-fade-in" onClick={() => setCouponFeedback(null)}>
          <div className="relative w-full max-w-[340px] overflow-hidden rounded-[28px] border border-white/60 bg-white shadow-[0_32px_90px_-16px_rgba(15,15,15,0.35)] animate-scale-up" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setCouponFeedback(null)}
              className="absolute right-3 top-3 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-black/15 text-white transition hover:bg-black/25 active:scale-90"
              aria-label="Cerrar"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.5} />
            </button>

            <div className={`relative overflow-hidden px-6 pb-5 pt-7 text-center ${couponFeedback.tone === 'success' ? 'bg-gradient-to-br from-sky-500 via-sky-600 to-blue-600' : 'bg-gradient-to-br from-rose-500 via-rose-600 to-red-600'}`}>
              <div className="absolute -right-6 -top-6 h-32 w-32 rounded-full bg-white/10 blur-2xl" />
              <div className="absolute -bottom-8 -left-6 h-28 w-28 rounded-full bg-white/10 blur-2xl" />
              <div className="relative z-10 mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/25 backdrop-blur-md">
                {couponFeedback.tone === 'success' ? (
                  <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                ) : (
                  <Tag className="h-8 w-8" />
                )}
              </div>
              <p className="relative z-10 text-lg font-black tracking-[-0.02em] text-white">{couponFeedback.title}</p>
            </div>

            <div className="px-6 py-5 text-center">
              {couponFeedback.message ? (
                <p className="text-[13px] font-medium leading-relaxed text-neutral-600">{couponFeedback.message}</p>
              ) : (
                <p className="text-[13px] font-medium leading-relaxed text-neutral-400">Tu cupón se ha tenido en cuenta en este pedido.</p>
              )}
            </div>

            <div className="h-1 w-full overflow-hidden bg-neutral-100">
              <div
                key={couponFeedback.title}
                className={`h-full ${couponFeedback.tone === 'success' ? 'bg-gradient-to-r from-sky-500 to-blue-600' : 'bg-gradient-to-r from-rose-500 to-red-600'}`}
                style={{ animation: 'couponFeedbackProgress 2s linear forwards' }}
              />
            </div>
          </div>
        </div>
      )}

      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onSuccess={handleLoginSuccess}
        apiBase={apiBase}
      />
      <SessionClosedModal open={sessionClosedOpen} onClose={() => setSessionClosedOpen(false)} onLogin={() => setShowAuthModal(true)} />

      {!cartFlowReady && <div className="fixed inset-0 z-[100] bg-black/30" aria-hidden="true" />}
      <CartRecoveryModal prompt={cartRecoveryPrompt} busy={cartRecoveryBusy} onRecover={() => void completeCartRecovery(true)} onContinue={() => void completeCartRecovery(false)} onRetry={() => cartExternalSessionChanged ? window.location.reload() : setCartRecoveryRetry(value => value + 1)} />
      <CartOwnerConflictModal conflict={cartOwnerConflict && cartOwnerConflict.owner === cartOwnerForUser(token ? sessionUser?.id : null) ? cartOwnerConflict : null} onChoose={resolveCartOwnerConflict} />

      {/* Product details: the browser manages focus and Escape for the dialog. */}
      {previewProduct && (
        <dialog
          ref={previewDialogRef}
          className={`wl-product-detail-dialog${previewProduct.images.length ? '' : ' is-text-only'}`}
          aria-labelledby="wl-product-detail-title"
          aria-describedby={previewProduct.description ? 'wl-product-detail-description' : undefined}
          onClose={() => { if (previewSuspendedRef.current) { previewSuspendedRef.current = false; return; } setPreviewProduct(null); setPreviewLightboxOpen(false); }}
          onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
        >
          <div
            className="wl-product-detail-card relative flex w-full flex-col overflow-hidden bg-white dark:bg-neutral-900"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close button */}
            <button
              type="button"
              onClick={() => previewDialogRef.current?.close()}
              aria-label="Cerrar detalle del producto"
              className="absolute right-3 top-3 z-20 flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-neutral-700 shadow-md backdrop-blur-sm transition hover:bg-white dark:bg-neutral-800/90 dark:text-zinc-300 dark:hover:bg-neutral-700"
            >
              <X className="h-4 w-4" />
            </button>

            {/* Image section */}
            <div className={`wl-product-detail-media${previewProduct.images.length ? '' : ' is-empty'}`}>
              {previewProduct.images.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setPreviewLightboxOpen(true)}
                  aria-label="Ampliar imagen"
                  className="relative flex h-full w-full cursor-zoom-in items-center justify-center appearance-none border-0 bg-transparent p-2 sm:p-4"
                >
                  <img
                    key={previewIndex}
                    src={previewProduct.images[previewIndex]}
                    alt={previewProduct.name}
                    loading="eager" decoding="async" fetchPriority="high"
                    draggable={false}
                    className="max-h-full max-w-full object-contain"
                    style={{ width: 'auto', height: 'auto' }}
                  />
                  <span className="pointer-events-none absolute bottom-4 right-4 flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white opacity-80 backdrop-blur-sm transition hover:opacity-100 dark:bg-white/20">
                    <ZoomIn className="h-3.5 w-3.5" /> Ampliar
                  </span>
                </button>
              ) : (
                <div className="wl-product-detail-placeholder">
                  <Utensils aria-hidden="true" />
                  <span>Foto no disponible</span>
                </div>
              )}
              {getMultiBuyInfo(previewProduct).isMultiBuy && (
                <span className="wl-product-card-badge">{getMultiBuyInfo(previewProduct).buy}x{getMultiBuyInfo(previewProduct).pay}</span>
              )}
              {previewProduct.images.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setPreviewIndex((prev) => (prev - 1 + previewProduct.images.length) % previewProduct.images.length)}
                    aria-label="Imagen anterior"
                    className="absolute left-2 top-1/2 z-10 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-white/80 text-neutral-700 shadow-md backdrop-blur-sm transition hover:bg-white hover:scale-105 active:scale-95 dark:bg-neutral-900/80 dark:text-zinc-300 dark:hover:bg-neutral-800"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewIndex((prev) => (prev + 1) % previewProduct.images.length)}
                    aria-label="Imagen siguiente"
                    className="absolute right-2 top-1/2 z-10 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-white/80 text-neutral-700 shadow-md backdrop-blur-sm transition hover:bg-white hover:scale-105 active:scale-95 dark:bg-neutral-900/80 dark:text-zinc-300 dark:hover:bg-neutral-800"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
                  </button>
                  <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 gap-1.5">
                    {previewProduct.images.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setPreviewIndex(idx)}
                        aria-label={`Ver imagen ${idx + 1}`}
                        aria-current={idx === previewIndex ? 'true' : undefined}
                        className={`h-1.5 rounded-full transition-all duration-300 ${idx === previewIndex ? 'w-5 bg-neutral-900 dark:bg-white' : 'w-1.5 bg-neutral-300 hover:bg-neutral-500 dark:bg-zinc-600'}`}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>

            <ImageZoomLightbox
              open={previewLightboxOpen && !!previewProduct}
              images={previewProduct?.images ?? []}
              index={previewIndex}
              onIndexChange={setPreviewIndex}
              name={previewProduct?.name ?? ''}
              onClose={() => setPreviewLightboxOpen(false)}
              portalTarget={previewDialogRef.current}
            />

            {/* Details section */}
            <div className="wl-product-detail-content">
              <div className="wl-product-detail-copy min-h-0 flex-1 overflow-y-auto">
                <p className="wl-product-detail-kicker">Menú WingsLab</p>
                <h2 id="wl-product-detail-title" className="wl-product-detail-title">{previewProduct.name}</h2>
                {previewProduct.description && (
                  <p id="wl-product-detail-description" className="wl-product-detail-description">{previewProduct.description}</p>
                )}
                <div className="wl-product-detail-price">
                  {previewProduct.sellBy === 'WEIGHT' ? (
                    <p className="wl-product-current-price text-2xl font-bold">{formatCurrency(previewProduct.unitPrice || previewProduct.price)}<span className="text-base font-medium text-neutral-500 dark:text-zinc-400">/kg</span></p>
                  ) : getMultiBuyInfo(previewProduct).isMultiBuy ? (
                    <div className="space-y-1">
                      <span className="wl-product-current-price text-2xl font-bold">{formatCurrency(getMultiBuyInfo(previewProduct).basePrice)}</span>
                      <div>
                        <span className="inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                          Compra {getMultiBuyInfo(previewProduct).buy} paga {getMultiBuyInfo(previewProduct).pay} · ahorras {formatCurrency(getMultiBuyInfo(previewProduct).savingsPerGroup)}
                        </span>
                      </div>
                    </div>
                  ) : previewProduct.discountPrice ? (
                    <div className="space-y-1">
                      <div className="flex items-baseline gap-2.5">
                        <span className="wl-product-current-price text-2xl font-bold">{formatCurrency(previewProduct.discountPrice)}</span>
                        <span className="text-sm text-neutral-400 line-through dark:text-zinc-500">{formatCurrency(previewProduct.price)}</span>
                      </div>
                      <span className="inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                        Ahorras {formatCurrency(previewProduct.price - previewProduct.discountPrice)}
                      </span>
                    </div>
                  ) : (
                    <p className="wl-product-current-price text-2xl font-bold">{formatCurrency(previewProduct.price)}</p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3 border-t border-neutral-100 p-4 dark:border-zinc-800 sm:px-7 sm:py-5">
                {(previewProduct.optionGroups?.length || previewProduct.sellBy === 'WEIGHT') ? (
                  <button
                    type="button"
                    disabled={!currentPreviewProduct || !getProductAvailability(currentPreviewProduct).available}
                    onClick={() => {
                      if (!currentPreviewProduct) return;
                      previewSuspendedRef.current = true;
                      previewDialogRef.current?.close();
                      addToCart(currentPreviewProduct);
                    }}
                    className="wl-product-detail-primary flex-1"
                  >
                    {!currentPreviewProduct || !getProductAvailability(currentPreviewProduct).available ? 'Producto no disponible' : 'Personalizar y agregar'}
                  </button>
                ) : (() => {
                  const qty = getCartQuantity(previewProduct.id);
                  return (
                    <>
                      {qty > 0 && (
                        <div className="flex items-center justify-between rounded-xl bg-neutral-50 p-1 dark:bg-neutral-800">
                          <button
                            type="button"
                            aria-label={`Quitar una unidad de ${previewProduct.name}`}
                            onClick={() => {
                              updateCartItem(previewProduct.id, { quantity: qty - 1 });
                            }}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-neutral-500 transition hover:bg-white hover:text-neutral-800 active:scale-90 dark:text-zinc-300 dark:hover:bg-neutral-700 dark:hover:text-zinc-100"
                          >
                            {qty === 1 ? (
                              <Trash2 className="h-4 w-4 text-red-500" />
                            ) : (
                              <Minus className="h-4 w-4" strokeWidth={2.5} />
                            )}
                          </button>
                          <span className="flex h-10 w-10 items-center justify-center text-base font-bold text-neutral-900 dark:text-white">{qty}</span>
                          <button
                            type="button"
                            aria-label={`Agregar una unidad de ${previewProduct.name}`}
                            disabled={!currentPreviewProduct || !getProductAvailability(currentPreviewProduct).available || qty >= getProductAvailability(currentPreviewProduct).maxQty}
                            onClick={() => { if (currentPreviewProduct) addToCart(currentPreviewProduct); }}
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-neutral-500 transition hover:bg-white hover:text-neutral-800 active:scale-90 dark:text-zinc-300 dark:hover:bg-neutral-700 dark:hover:text-zinc-100"
                          >
                            <Plus className="h-4 w-4" strokeWidth={2.5} />
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={qty === 0 && (!currentPreviewProduct || !getProductAvailability(currentPreviewProduct).available)}
                        onClick={() => {
                          if (qty === 0 && currentPreviewProduct) addToCart(currentPreviewProduct);
                          else if (qty > 0) previewDialogRef.current?.close();
                        }}
                        className="wl-product-detail-primary flex-1"
                      >
                        {qty > 0 ? 'Listo' : !currentPreviewProduct || !getProductAvailability(currentPreviewProduct).available ? 'Producto no disponible' : 'Agregar al carrito'}
                      </button>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        </dialog>
      )}

      {cardCheckoutDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pago con tarjeta"
          className="fixed inset-0 z-[200] overflow-y-auto overscroll-contain bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100"
        >
          <CardPaymentCheckout
            draft={cardCheckoutDraft}
            backHref="/"
            onBack={(event) => {
              event.preventDefault();
              setCardCheckoutDraft(null);
              setCardCheckoutDraftState(null);
              window.dispatchEvent(new Event('wl:refresh-saved-cards'));
            }}
            onUnavailable={() => {
              setCardCheckoutDraft(null);
              setCardCheckoutDraftState(null);
              setShowCardSessionNotice(true);
            }}
            onVerified={() => {
              setCardCheckoutDraftState(null);
              closeCheckout();
              setIsCartOpen(false);
            }}
          />
        </div>
      )}
    </main>
  );
}


function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm text-neutral-600 dark:text-zinc-300">
      <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-neutral-500 dark:text-zinc-400">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type={type}
        className="rounded-xl border border-black/[0.08] dark:border-white/10 bg-neutral-50/70 dark:bg-zinc-800 px-4 py-3 text-sm text-neutral-950 dark:text-neutral-100 outline-none transition placeholder:text-neutral-400/80 dark:placeholder:text-zinc-500 focus:border-sky-400 focus:bg-white dark:focus:bg-zinc-700 focus:ring-4 focus:ring-sky-400/15"
      />
    </label>
  );
}

function EmptyState({ text, compact = false }: { text: string; compact?: boolean }) {
  return (
    <div className={`rounded-[28px] border border-dashed border-black/10 bg-neutral-50 text-center text-neutral-500 ${compact ? 'px-4 py-6' : 'px-6 py-12'}`}>
      <p className="text-sm leading-6">{text}</p>
    </div>
  );
}

function Callout({
  tone,
  children,
}: {
  tone: 'danger' | 'success' | 'warning';
  children: React.ReactNode;
}) {
  const palette = {
    danger: 'border-rose-200 bg-rose-50 text-rose-700',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    warning: 'border-amber-200 bg-amber-50 text-amber-700',
  } as const;

  return (
    <div className={`rounded-[24px] border px-4 py-3 text-sm leading-6 ${palette[tone]}`}>
      {children}
    </div>
  );
}

function TransientNoticeBanner({
  notice,
  onClose,
  onRefundAction: _onRefundAction,
  apiBase: _apiBase,
  token: _token,
}: {
  notice: TransientNotice;
  onClose: () => void;
  onRefundAction?: (orderId: string) => void;
  apiBase?: string;
  token?: string;
}) {
  const styles = {
    success: {
      iconCircle: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
    },
    danger: {
      iconCircle: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300',
    },
    info: {
      iconCircle: 'bg-neutral-100 text-neutral-700 dark:bg-zinc-800 dark:text-zinc-200',
    },
  } as const;

  const s = styles[notice.tone];

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-labelledby="transient-notice-title" aria-describedby="transient-notice-description">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={notice.dismissible !== false ? onClose : undefined} />
      <div className="relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-[28px] border border-neutral-200 bg-white px-5 pb-5 pt-7 text-center shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 sm:p-7">
        {notice.dismissible !== false && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar aviso"
            className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-neutral-500 transition hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        )}

        <div className={`mx-auto flex h-16 w-16 items-center justify-center rounded-2xl ${s.iconCircle}`}>
          <svg aria-hidden="true" className="h-8 w-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            {notice.tone === 'success' ? (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            ) : notice.tone === 'danger' ? (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
            )}
          </svg>
        </div>

        <h2 id="transient-notice-title" className="mt-5 text-xl font-extrabold tracking-tight text-neutral-950 dark:text-white">{notice.title}</h2>

        <p id="transient-notice-description" className="mx-auto mt-2 max-w-xs text-sm leading-6 text-neutral-600 dark:text-zinc-300">{notice.description}</p>

        {notice.requiresAcknowledgement && (
          <button
            type="button"
            onClick={onClose}
            className="mt-6 min-h-12 w-full rounded-2xl bg-red-700 px-5 py-3 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
          >
            Entendido
          </button>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ status, businessType }: { status: OrderStatus; businessType?: string }) {
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-tight ${statusPaletteMap[status]}`}>
      {orderStatusLabel(status, businessType)}
    </span>
  );
}

const storefrontCurrencyFormatter = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
});

function formatCurrency(amount: number) {
  return storefrontCurrencyFormatter.format(toMoney(amount));
}

function formatDeliverySummary(fee?: number | null) {
  const normalizedFee = toMoney(fee);

  return normalizedFee > 0 ? formatCurrency(normalizedFee) : 'Sin costo';
}

function toMoney(value: number | null | undefined) {
  if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
    return 0;
  }

  return value;
}

function formatDate(date: string) {
  return new Intl.DateTimeFormat('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(date));
}
// ── Horario de atención (modal del chip "Estado") ──────────────────────────
// Los helpers viven en `lib/operatingHours`; solo se importan y consumen aquí.

function buildDetailAddressLabel(address: CustomerOrderDetail['address'] | null | undefined) {
  if (!address) return '';
  return [
    `${address.street} ${address.number}`.trim(),
    address.neighborhood,
    address.city,
  ]
    .filter(Boolean)
    .join(', ');
}

function getCheckoutValidationMessage(
  checkoutForm: CheckoutForm,
  cart: CartItem[],
  selectedRestaurant: PublicRestaurantDetail | null,
  token: string,
  fulfillmentType: 'DELIVERY' | 'PICKUP',
  hasCoupon: boolean,
  hasCardReward: boolean,
  scheduledDeliveryAt?: string | null,
) {
  if (!token) {
    return 'Inicia sesion como cliente para confirmar pedidos.';
  }

  if (!selectedRestaurant) {
    return 'Selecciona un restaurante antes de pasar al checkout.';
  }

  const availabilityMessage = restaurantAvailabilityValidationMessage(
    selectedRestaurant.isOpen,
    scheduledDeliveryAt,
    selectedRestaurant.operatingHours || [],
  );
  if (availabilityMessage) return availabilityMessage;

  if (cart.length === 0) {
    return 'Agrega al menos un producto al carrito.';
  }

  const acceptedMethods = getAcceptedPaymentMethods(selectedRestaurant);
  if (!checkoutForm.paymentMethod) {
    return 'Selecciona un método de pago para continuar.';
  }
  if (!acceptedMethods.includes(checkoutForm.paymentMethod)) {
    return checkoutForm.paymentMethod === 'CREDIT_CARD'
      ? 'Este restaurante no acepta pagos con tarjeta. Selecciona efectivo.'
      : 'Este restaurante no acepta pagos en efectivo.';
  }
  if (checkoutForm.paymentMethod === 'CREDIT_CARD' && hasCoupon) {
    return 'Los cupones aún no están disponibles con tarjeta. Quita el cupón para continuar.';
  }
  if (checkoutForm.paymentMethod === 'CREDIT_CARD' && hasCardReward) {
    return 'Solo los regalos de fidelidad están disponibles con tarjeta. Quita el descuento para continuar.';
  }

  if (
    fulfillmentType !== 'PICKUP' &&
    (!checkoutForm.street.trim() ||
      !checkoutForm.number.trim() ||
      !checkoutForm.neighborhood.trim())
  ) {
    return 'Completa la dirección de entrega para continuar.';
  }

  return '';
}

/**
 * Calcula la distancia en línea recta entre dos coordenadas (Fórmula de Haversine).
 */
function calculateHaversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  
  const R = 6371; // Radio de la Tierra en km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon/2) * Math.sin(dLon/2);
    
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

let addressSearchSource: ReturnType<typeof createPlacesSource> | null = null;

function searchAddress(query: string, setAddressSuggestions: (val: any[]) => void, setIsSearchingAddress: (val: boolean) => void) {
  if (!addressSearchSource) {
    addressSearchSource = createPlacesSource();
  }
  addressSearchSource.search(query, {
    onResults: setAddressSuggestions,
    onBusy: setIsSearchingAddress,
  });
}

async function handleSelectSuggestion(
  suggestion: any,
  setCheckoutForm: any,
  setAddressSearchQuery: any,
  setAddressSuggestions: any,
  setNewAddressStep: any
) {
  if (!suggestion.place_id) return;

  try {
    const place = await fetchSelectedPlaceFields(suggestion, ['addressComponents', 'location', 'formattedAddress']);
    if (!place.location) throw new Error('Place has no location');
    const components = place.addressComponents || [];
    const getComponent = (type: string) => components.find((c: any) => c.types?.includes(type))?.longText || '';
    const houseNumber = getComponent('street_number');
    const street = getComponent('route');
    const neighborhood = getComponent('sublocality') || getComponent('neighborhood');
    const city = getComponent('locality');
    const state = getComponent('administrative_area_level_1');
    const zipCode = getComponent('postal_code');
    const lat = place.location.lat();
    const lng = place.location.lng();

    setCheckoutForm((current: any) => ({
      ...current,
      street: street || suggestion.name || '',
      number: houseNumber || '',
      neighborhood: neighborhood || '',
      city: city || '',
      state: state || '',
      zipCode: zipCode || '',
      latitude: String(lat),
      longitude: String(lng),
    }));
    
    setAddressSearchQuery(place.formattedAddress || suggestion.name);
    setAddressSuggestions([]);
    setNewAddressStep('details');
  } catch {
    console.error('Could not load selected Places result.');
  }
}

/** Etiqueta de los métodos de pago vigentes. */
function formatPaymentMethodLabel(method: string): string {
  if (method === 'CASH') return 'Efectivo';
  if (method === 'CREDIT_CARD' || method === 'CARD') return 'Tarjeta';
  return 'Pago anterior';
}

function getAcceptedPaymentMethods(restaurant: PublicRestaurantDetail | null): string[] {
  if (restaurant?.acceptedPaymentMethods) {
    return restaurant.acceptedPaymentMethods.filter(method => (PAYMENT_METHODS as readonly string[]).includes(method));
  }
  // Fallback para datos viejos en caché: derivar del estado actual.
  const methods: string[] = [];
  if (restaurant?.acceptsCash !== false) methods.push('CASH');
  if (restaurant?.acceptsCard === true) methods.push('CREDIT_CARD');
  return methods;
}

function orderStatusLabel(status: OrderStatus, businessType?: string): string {
  return getOrderStatusLabel(status, businessType);
}

const statusPaletteMap: Record<OrderStatus, string> = {
  PENDING: 'border-amber-200 bg-amber-50 text-amber-700',
  CONFIRMED: 'border-sky-200 bg-sky-50 text-[var(--accent-strong)]',
  PREPARING: 'border-orange-200 bg-orange-50 text-orange-700',
  READY: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  PICKED_UP: 'border-teal-200 bg-teal-50 text-teal-700',
  IN_TRANSIT: 'border-cyan-200 bg-cyan-50 text-cyan-700',
  DELIVERED: 'border-lime-200 bg-lime-50 text-lime-700',
  CANCELLED: 'border-neutral-200 bg-neutral-100 text-neutral-600',
  REJECTED: 'border-rose-200 bg-rose-50 text-rose-700',
};

function isActiveOrderStatus(status: string) {
  const normalizedStatus = normalizeOrderStatusValue(status);

  return ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'PICKED_UP', 'IN_TRANSIT', 'DRIVER_ARRIVED'].includes(normalizedStatus);
}


function normalizeOrderStatusValue(status: string) {
  return status.trim().toUpperCase().replace(/[\s-]+/g, '_');
}

function applyDeliveryPreset(form: CheckoutForm, preset: DeliveryPreset): CheckoutForm {
  return {
    ...form,
    city: form.city.trim() || preset.city,
    state: form.state.trim() || preset.state,
    zipCode: form.zipCode.trim() || preset.zipCode,
    country: form.country.trim() || preset.country,
    latitude: form.latitude.trim() || preset.latitude,
    longitude: form.longitude.trim() || preset.longitude,
  };
}

function getDeliveryPreset(region?: string): DeliveryPreset {
  const normalizedRegion = normalizeRegion(region);

  if (normalizedRegion.includes('puruaran')) {
    return {
      city: 'Puruaran',
      state: 'Michoacan',
      zipCode: '61682',
      country: 'MX',
      latitude: '19.3076',
      longitude: '-101.1419',
      label: 'Puruaran, Michoacan',
    };
  }

  return {
    city: toDisplayRegion(region) || 'Puruaran',
    state: 'Michoacan',
    zipCode: '61682',
    country: 'MX',
    latitude: '19.3076',
    longitude: '-101.1419',
    label: `${toDisplayRegion(region) || 'Puruaran'}, Michoacan`,
  };
}

function normalizeRegion(value?: string) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function toDisplayRegion(value?: string) {
  const normalized = (value || '')
    .replace(/[-_]+/g, ' ')
    .trim();

  if (!normalized) {
    return '';
  }

  return normalized
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
