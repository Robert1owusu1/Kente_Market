import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type React from 'react';
import { 
  FaCreditCard, 
  FaMobileAlt, 
  FaShieldAlt, 
  FaArrowLeft, 
  FaCheck, 
  FaClock,
  FaTruck, 
  FaMapMarkerAlt, 
  FaUser,
  FaLock,
  FaExclamationTriangle
} from 'react-icons/fa';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { useCart } from '../../Context/CartContext';
import { calcSubtotal, calcTax, round2 } from '../../utils/pricing';
import { useVatRate } from '../../slices/pricingApiSlice';
import { resolvePayableTotal } from '../../utils/payments';
import { sanitizeInput } from '../../utils/sanitize';
import {
  savePendingPaymentRef,
  readPendingPaymentRef,
  clearPendingPaymentRef,
  PAYMENT_CONFIRMATION_DELAYED_MESSAGE,
} from '../../utils/paymentRef';
import { useGetOrderByIdQuery, useUpdateOrderMutation, useCreateOrderMutation } from '../../slices/ordersApiSlice';
import { useGetMyReferralsQuery, usePayOrderWithEarningsMutation } from '../../slices/referralsApiSlice';
import { useGetStoreCreditQuery, usePayOrderWithStoreCreditMutation, useApplyStoreCreditToOrderMutation } from '../../slices/giftCardsApiSlice';
import axios from 'axios';
import type { FormErrors } from "../../types/domain";
import { formatCedi } from '../../utils/formatCurrency';
import InternationalAddressForm, { emptyInternationalAddress } from '../../components/Address/InternationalAddressForm';
import type { InternationalAddress } from '../../components/Address/InternationalAddressForm';
import { normalizeDestinationCode, isValidPhoneForDestination, hasPayableAmountChanged, internationalDisplayTotals, DESTINATION_NAMES } from '../../utils/internationalCheckout';

interface AppliedCoupon {
  code: string;
  discountType?: 'percentage' | 'fixed' | string;
  discountValue?: number | string;
  /** Discount the server actually booked (may be capped below the coupon's face value). */
  amount?: number;
  [key: string]: unknown;
}

interface PaystackResponse {
  reference?: string;
  trxref?: string;
  transaction?: string;
  status?: string;
  [key: string]: unknown;
}

interface PaystackConfig {
  key: string;
  email: string;
  amount: number;
  currency: string;
  ref: string;
  channels: string[];
  metadata: Record<string, unknown>;
  onSuccess: (transaction: PaystackResponse) => void;
  onCancel: () => void;
  [key: string]: unknown;
}

const hasPaystack = (): boolean =>
  Boolean((window as unknown as { PaystackPop?: unknown }).PaystackPop);

const makePaystackPopup = (): PaystackPopInstance => {
  const ctor = (window as unknown as { PaystackPop: new () => PaystackPopInstance }).PaystackPop;
  return new ctor();
};

interface PaystackPopInstance {
  newTransaction(config: PaystackConfig): void;
}

// Pickup stations offered when the customer chooses "pickup" instead of
// door-to-door delivery. Drawn from the platform's physical collection points.
const PICKUP_STATIONS = [
  { name: 'Accra Mall', town: 'Accra', region: 'Greater Accra' },
  { name: 'Osu (Oxford Street)', town: 'Accra', region: 'Greater Accra' },
  { name: 'Madina Market', town: 'Madina', region: 'Greater Accra' },
  { name: 'Tema Community 7', town: 'Tema', region: 'Greater Accra' },
  { name: 'Adum (Kumasi Central)', town: 'Kumasi', region: 'Ashanti' },
  { name: 'Kejetia Market', town: 'Kumasi', region: 'Ashanti' },
  { name: 'Takoradi Market Circle', town: 'Takoradi', region: 'Western' },
  { name: 'Cape Coast (Old Market)', town: 'Cape Coast', region: 'Central' },
  { name: 'Koforidua (Jackson Park)', town: 'Koforidua', region: 'Eastern' },
  { name: 'Ho (Municipal Market)', town: 'Ho', region: 'Volta' },
  { name: 'Tamale (Main Market)', town: 'Tamale', region: 'Northern' },
  { name: 'Sunyani (Central Market)', town: 'Sunyani', region: 'Bono' },
];

export default function CheckoutPage() {
  const navigate = useNavigate();
  const [updateOrder] = useUpdateOrderMutation();
  const [createOrder] = useCreateOrderMutation();
  const { id: orderIdParam } = useParams();
  const { cartItems, clearCart } = useCart();

  // Pre-created order (created by CartPage before it routed here). Used to
  // (a) charge the SERVER's total and (b) key the persisted payment reference.
  const preOrderId = orderIdParam && !Number.isNaN(Number(orderIdParam)) ? Number(orderIdParam) : null;

  // In-memory copy of the Paystack reference of the charge that already
  // succeeded; sessionStorage (see utils/paymentRef) backs it up so a
  // refresh/redirect can still recover it.
  const pendingPaymentRef = useRef<string | null>(null);

  const [activeStep, setActiveStep] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState('');
  const [selectedMomoProvider, setSelectedMomoProvider] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [sameAsShipping, setSameAsShipping] = useState(true);
  const [deliveryMethod, setDeliveryMethod] = useState<'home' | 'pickup'>('home');
  const [pickupStation, setPickupStation] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});
  const [isPaystackLoaded, setIsPaystackLoaded] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  // V-01: authoritative NET total returned by the server when the coupon is
  // booked. Latched from the mutation response (not from a refetch) so the
  // charge can never use a stale pre-coupon value.
  const [couponNetTotal, setCouponNetTotal] = useState<number>(NaN);
  const [couponLoading, setCouponLoading] = useState(false);

  // 🌍 Checkout workstream: international destination. Ghana stays the
  // default so the existing flow is unchanged; other supported countries
  // use the InternationalAddressForm + backend validation below.
  const [intlAddress, setIntlAddress] = useState<InternationalAddress>(() => emptyInternationalAddress());
  const destinationCode = normalizeDestinationCode(intlAddress.countryCode) ?? 'GH';
  const isInternational = deliveryMethod === 'home' && destinationCode !== 'GH';
  // Ghana orders start on Mobile Money (how most customers pay); an order that
  // becomes international is moved off it, since MoMo is Ghana-only.
  useEffect(() => {
    if (isInternational && paymentMethod === 'momo') setPaymentMethod('card');
    else if (!isInternational && !paymentMethod) setPaymentMethod('momo');
  }, [isInternational, paymentMethod]);
  const [shippingEligibility, setShippingEligibility] = useState<{ supported: boolean; message?: string; mock?: boolean; chargeableShippingGHS?: number | null } | null>(null);
  // Payment-amount freeze: the first finite payable total is captured and
  // any silent change afterwards blocks payment instead of charging anew.
  const initialPayableRef = useRef<number | null>(null);

  // Secure environment variable handling>
  const paystackPublicKey = import.meta.env.VITE_PAYSTACK_PUBLIC_KEY;

  // Check if Paystack is loaded
  useEffect(() => {
    const checkPaystack = () => {
      if (hasPaystack()) {
        setIsPaystackLoaded(true);
      } else {
        console.warn('Paystack not loaded yet');
        setTimeout(checkPaystack, 1000);
      }
    };
    checkPaystack();
  }, []);

  // Validate Paystack key
  useEffect(() => {
    if (!paystackPublicKey || paystackPublicKey.includes('xxxx') || paystackPublicKey.length < 20) {
 console.error(' Invalid Paystack public key');
      toast.error('Payment system not configured. Please contact support.');
    }
  }, [paystackPublicKey]);

  // Form States
  const [shippingAddress, setShippingAddress] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    region: '',
    postalCode: '',
    country: 'Ghana'
  });

  const [billingAddress, setBillingAddress] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    region: '',
    postalCode: '',
    country: 'Ghana'
  });

  const [momoNumber, setMomoNumber] = useState('');

  // 🌍 Effective shipping address: Ghana uses the legacy form above;
  // international home delivery maps the InternationalAddressForm fields onto
  // the legacy order payload shape (address/addressLine1 + countryCode) so the
  // backend validator sees one consistent contract.
  const effectiveShippingAddress = useMemo(() => {
    if (isInternational) {
      return {
        firstName: intlAddress.firstName,
        lastName: intlAddress.lastName,
        email: intlAddress.email,
        phone: intlAddress.phone,
        address: intlAddress.addressLine1,
        addressLine1: intlAddress.addressLine1,
        addressLine2: intlAddress.addressLine2,
        city: intlAddress.city,
        region: intlAddress.region,
        postalCode: intlAddress.postalCode,
        country: intlAddress.countryCode,
        countryCode: intlAddress.countryCode,
      };
    }
    return { ...shippingAddress, countryCode: 'GH' as const };
  }, [isInternational, intlAddress, shippingAddress]);

  // Redirect if cart is empty
  useEffect(() => {
    if (cartItems.length === 0) {
      toast.info('Your cart is empty');
      navigate('/cartpage');
    }
  }, [cartItems, navigate]);

 // Memoized calculations for performance
  const vatRate = useVatRate();
  const orderTotals = useMemo(() => {
    // Local estimate only (the server prices the order): items subtotal, VAT
    // at the admin's rate (NaN until it loads, never a guessed rate) and the
    // coupon discount. Delivery comes from the shipping quote below.
    const itemsSubtotal = calcSubtotal(cartItems);
    let appliedDiscountValue = 0;
    if (appliedCoupon && Number.isFinite(appliedCoupon.amount)) {
      // The server caps coupons (admin coupons at the platform commission,
      // seller coupons at the seller's proceeds), so show what it booked.
      appliedDiscountValue = Number(appliedCoupon.amount);
    } else if (appliedCoupon) {
      const discountValue = Number(appliedCoupon.discountValue) || 0;
      if (appliedCoupon.discountType === 'percentage') {
        appliedDiscountValue = (itemsSubtotal * discountValue / 100);
      } else {
        appliedDiscountValue = Math.min(discountValue, itemsSubtotal);
      }
    }
    const subtotal = itemsSubtotal;
    const tax = vatRate === null ? NaN : calcTax(subtotal, vatRate);
    const discount = round2(Math.min(Math.max(appliedDiscountValue, 0), subtotal));
    return { subtotal, tax, discount };
  }, [cartItems, appliedCoupon, vatRate]);

  const { subtotal, tax, discount } = orderTotals;
  // Shown/estimated delivery and total: the server's quote for this cart
  // (per-seller fee, any destination). Null until known.
  const quoted = internationalDisplayTotals({ subtotal, tax, discount }, shippingEligibility?.chargeableShippingGHS);
  const total = quoted.total ?? NaN;

 // Charge the SERVER's total, not localStorage cart prices. The pre-created
  // order already carries the API's own tax/shipping/discount math, so its
  // totalAmount is what Paystack must be initialized with. The localStorage
  // computation (orderTotals above) is only the fallback while the order has
  // not loaded yet (or if that request fails).
  // SECURITY FIX (V-01): After a coupon is applied via PUT, the server order's
  // totalAmount is the NET amount. We always charge the server total when available.
  const { data: serverOrder } = useGetOrderByIdQuery(preOrderId ?? 0, { skip: !preOrderId });
  const serverTotal = serverOrder ? Number(serverOrder.totalAmount) : NaN;
  // V-01: charge precedence, most-authoritative first —
  //   1. the NET total latched from the coupon-apply response (no refetch race)
  //   2. the cached server order total
  //   3. the local cart computation, only while the order has not loaded
  const payableTotal = resolvePayableTotal(
    couponNetTotal,
    resolvePayableTotal(serverTotal, total)
  );

  // Freeze the initialized payment amount: capture once, never silently move.
  useEffect(() => {
    if (Number.isFinite(payableTotal) && payableTotal > 0 && initialPayableRef.current === null) {
      initialPayableRef.current = payableTotal;
    }
  }, [payableTotal]);

  // Refresh/retry guard: once initialized, the payable total must not move.
  // A changed total blocks payment until the customer refreshes the order.
  const payableAmountChanged = hasPayableAmountChanged(initialPayableRef.current, payableTotal);

  // What the summary and Pay buttons SHOW: the quote's exact delivery fee
  // (each seller's fee, or the platform default) and the total the server will
  // book at Pay. The charge itself is unchanged: syncAddressTotals re-books on
  // the server and Paystack is initialized with that figure. In Ghana the
  // local estimate shows until the quote arrives; abroad nothing is guessed.
  const shownShipping = quoted.shipping;
  const shownTotal = quoted.total;
  const shownPayable = isInternational ? quoted.total : payableTotal;

  // Shipping eligibility for the selected destination (DB-backed carrier
  // rates + per-vendor destination checks). Fail-closed: an unsupported
  // destination, a vendor opt-out, or a lookup failure blocks payment; while
  // the lookup is pending, international payment stays blocked too.
  useEffect(() => {
    // Pickup stations are in Ghana; the quote also carries the exact per-seller
    // delivery fee for Ghana orders, not only the international eligibility.
    const quoteCountry = deliveryMethod === 'home' ? destinationCode : 'GH';
    let cancelled = false;
    setShippingEligibility(null);
    axios
      .post('/api/checkout/international/shipping-options', {
        countryCode: quoteCountry,
        subtotal,
        region: isInternational ? intlAddress.region || undefined : undefined,
        // Product ids only: the server resolves each item's vendor itself and
        // refuses the quote when any of them does not ship here.
        items: cartItems.map((item) => ({
          productId: (item as { id?: unknown; product?: unknown; productId?: unknown }).id
            ?? (item as { product?: unknown }).product ?? (item as { productId?: unknown }).productId,
          qty: (item as { quantity?: unknown }).quantity ?? 1,
        })),
      })
      .then(({ data }) => {
        if (!cancelled) {
          setShippingEligibility({
            supported: Boolean(data?.supported),
            mock: Boolean(data?.mock),
            message: data?.supported ? undefined : data?.message,
            chargeableShippingGHS: typeof data?.chargeableShippingGHS === 'number' ? data.chargeableShippingGHS : null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const message = err?.response?.data?.message || 'Shipping not available to this destination';
          setShippingEligibility({ supported: false, message });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [deliveryMethod, destinationCode, subtotal, isInternational, intlAddress.region, cartItems]);

  // Validate total amount
  useEffect(() => {
    if (cartItems.length > 0 && total <= 0) {
      toast.error('Invalid order total');
      navigate('/cartpage');
    }
  }, [total, navigate, cartItems.length]);

  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) {
      toast.error('Please enter a coupon code');
      return;
    }
    if (!preOrderId) {
      toast.error('Order not found. Please restart checkout.');
      return;
    }
    setCouponLoading(true);
    try {
      // SECURITY FIX (V-01): Apply coupon to the server order BEFORE charging.
      // This ensures the server's totalAmount reflects the discount, so Paystack
      // is initialized with the NET amount. The coupon is validated server-side
      // and the order's totalAmount/discount/couponId are updated atomically.
      //
      // This MUST go through the RTK `updateOrder` mutation, never raw axios:
      // the raw axios PUT left `useGetOrderByIdQuery` serving the PRE-coupon
      // total, and `payableTotal` below prefers that cached value — so Paystack
      // was initialised with the GROSS amount while the server had booked the
      // NET one. `verify-paystack` then rejects on `paidKobo !== expectedKobo`
      // (backend/routes/paymentRoutes.js), the money is captured by Paystack and
      // the order never flips to 'paid'. The mutation invalidates the Order tag
      // (slices/ordersApiSlice.ts), and the returned total is latched below so
      // the charge is correct even if Pay is clicked before the refetch lands.
      const updated = await updateOrder({
        orderId: preOrderId,
        couponCode: couponCode.trim(),
      }).unwrap() as unknown as {
        order?: {
          totalAmount?: number | string;
          discount?: number | string;
          discountType?: AppliedCoupon['discountType'];
          discountValue?: AppliedCoupon['discountValue'];
        };
        message?: string;
      };
      const netTotal = Number(updated.order?.totalAmount);
      if (updated.order && Number.isFinite(netTotal) && netTotal > 0) {
        setCouponNetTotal(netTotal);
        // Server-confirmed total: re-baseline the freeze so only silent
        // moves (not this explicit coupon change) trip the guard.
        initialPayableRef.current = netTotal;
        setAppliedCoupon({
          code: couponCode.trim(),
          discountType: updated.order.discountType,
          discountValue: updated.order.discountValue,
          amount: Number(updated.order.discount),
        });
        toast.success('Coupon applied successfully');
      } else {
        toast.error(updated.message || 'Failed to apply coupon');
      }
    } catch (err) {
      // RTK unwrap rejects with `{ data: {...} }`; raw axios rejects with
      // `{ response: {...} }`. Handle both so a rejected coupon still shows the
      // server's own message (e.g. "Coupon usage limit reached").
      const e = err as
        | { data?: { message?: string }; response?: { data?: { message?: string } }; message?: string }
        | undefined;
      toast.error(e?.data?.message || e?.response?.data?.message || e?.message || 'Failed to apply coupon');
    } finally {
      setCouponLoading(false);
    }
  };

  const momoProviders = useMemo(() => [
    { id: 'mtn', name: 'MTN Mobile Money', short: 'MTN', color: 'bg-yellow-500', prefix: ['024', '025', '053', '054', '055', '059'] },
    { id: 'vodafone', name: 'Vodafone Cash', short: 'VF', color: 'bg-red-600', prefix: ['020', '050'] },
    { id: 'airteltigo', name: 'AirtelTigo Money', short: 'AT', color: 'bg-green-600', prefix: ['027', '026', '056', '057'] },
    { id: 'telecel', name: 'Telecel Cash', short: 'TC', color: 'bg-blue-600', prefix: ['023', '028'] }
  ], []);

  const ghanaRegions = useMemo(() => [
    'Greater Accra', 'Ashanti', 'Western', 'Central', 'Eastern', 'Volta', 
    'Northern', 'Upper East', 'Upper West', 'Brong Ahafo', 'Western North',
    'Ahafo', 'Bono', 'Bono East', 'Oti', 'Savannah', 'North East'
  ], []);

  const steps = [
    { id: 1, name: 'Shipping', icon: FaTruck },
    { id: 2, name: 'Payment', icon: FaShieldAlt },
    { id: 3, name: 'Review', icon: FaCheck }
  ];

 // Validate Ghana phone number
  const validateGhanaPhone = (phone: string) => {
    const cleaned = phone.replace(/\s/g, '');
    if (cleaned.startsWith('+233')) {
      return /^\+233[0-9]{9}$/.test(cleaned);
    } else if (cleaned.startsWith('0')) {
      return /^0[0-9]{9}$/.test(cleaned);
    }
    return false;
  };

 // Auto-detect mobile money provider
  const detectMomoProvider = useCallback((phoneNumber: string) => {
    const cleaned = phoneNumber.replace(/\s/g, '');
    const prefix = cleaned.substring(0, 3);
    
    const provider = momoProviders.find(p => p.prefix.includes(prefix));
    return provider?.id || null;
  }, [momoProviders]);

 // Format phone number for display
  const formatPhoneNumber = (value: string) => {
    const cleaned = value.replace(/\D/g, '');
    const match = cleaned.match(/^(\d{3})(\d{3})(\d{4})$/);
    
    if (match) {
      return `${match[1]} ${match[2]} ${match[3]}`;
    }
    return value;
  };

 // Field validation with error tracking
  const validateField = (field: keyof typeof shippingAddress, value: string) => {
    const errors = { ...fieldErrors };
    
    switch (field) {
      case 'email':
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          errors.email = 'Invalid email format';
        } else {
          delete errors.email;
        }
        break;
      case 'phone':
        if (isInternational) {
          if (!isValidPhoneForDestination(value, destinationCode)) {
            errors.phone = `Invalid phone number for ${DESTINATION_NAMES[destinationCode] ?? destinationCode}`;
          } else {
            delete errors.phone;
          }
        } else if (!validateGhanaPhone(value)) {
          errors.phone = 'Invalid phone number (use +233 XX XXX XXXX or 0XX XXX XXXX)';
        } else {
          delete errors.phone;
        }
        break;
      case 'firstName':
      case 'lastName':
        if (value.length < 2) {
          errors[field] = 'Must be at least 2 characters';
        } else {
          delete errors[field];
        }
        break;
      case 'address':
        if (value.length < 5) {
          errors.address = 'Please provide a complete address';
        } else {
          delete errors.address;
        }
        break;
      case 'city':
        if (value.length < 2) {
          errors.city = 'Please enter a valid city';
        } else {
          delete errors.city;
        }
        break;
      default:
        break;
    }
    
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const updateShippingAddress = (field: keyof typeof shippingAddress, value: string) => {
    const sanitized = sanitizeInput(value);
    setShippingAddress(prev => ({ ...prev, [field]: sanitized }));
    if (sameAsShipping) {
      setBillingAddress(prev => ({ ...prev, [field]: sanitized }));
    }
  };

  const updateBillingAddress = (field: keyof typeof billingAddress, value: string) => {
    const sanitized = sanitizeInput(value);
    setBillingAddress(prev => ({ ...prev, [field]: sanitized }));
  };

  const validateShippingForm = () => {
    // 🌍 Fail-closed: an unsupported destination, a failed shipping lookup,
    // or a still-pending lookup for an international destination blocks
    // checkout before any address validation runs. (Domestic GH keeps the
    // previous behavior; the server re-enforces eligibility at order write.)
    if (deliveryMethod === 'home' && isInternational && shippingEligibility?.supported !== true) {
      toast.error(shippingEligibility?.message || 'Checking shipping availability for this destination…');
      return false;
    }
    if (isInternational) {
      const v = intlAddress;
      if (!v.firstName.trim() || !v.lastName.trim() || !v.email.trim() || !v.phone.trim()
        || !v.addressLine1.trim() || !v.city.trim() || !v.postalCode.trim()) {
        toast.error('Please complete all required international address fields');
        return false;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) {
        toast.error('Invalid email format');
        return false;
      }
      if (!isValidPhoneForDestination(v.phone, destinationCode)) {
        toast.error(`Invalid phone number for ${DESTINATION_NAMES[destinationCode] ?? destinationCode}`);
        return false;
      }
      return true;
    }
    if (deliveryMethod === 'pickup') {
      if (!pickupStation.trim()) {
        toast.error('Please select a pickup station');
        return false;
      }
      const required: (keyof typeof shippingAddress)[] = ['firstName', 'lastName', 'email', 'phone'];
      for (const field of required) {
        if (!shippingAddress[field]) {
          toast.error(`Please fill in ${field.replace(/([A-Z])/g, ' $1').toLowerCase()}`);
          return false;
        }
        if (!validateField(field, shippingAddress[field])) {
          return false;
        }
      }
      if (Object.keys(fieldErrors).length > 0) {
        toast.error('Please fix all form errors before continuing');
        return false;
      }
      return true;
    }

    const required: (keyof typeof shippingAddress)[] = ['firstName', 'lastName', 'email', 'phone', 'address', 'city', 'region'];
    let isValid = true;
    
    for (const field of required) {
      if (!shippingAddress[field]) {
        toast.error(`Please fill in ${field.replace(/([A-Z])/g, ' $1').toLowerCase()}`);
        isValid = false;
        break;
      }
      if (!validateField(field, shippingAddress[field])) {
        isValid = false;
        break;
      }
    }
    
    if (Object.keys(fieldErrors).length > 0) {
      toast.error('Please fix all form errors before continuing');
      return false;
    }
    
    return isValid;
  };

  const validatePaymentForm = () => {
    if (!paymentMethod) {
      toast.error('Please select a payment method');
      return false;
    }

    // 🌍 Mobile Money is Ghana-only. International orders pay by card
    // through the same Paystack popup (charge currency stays GHS).
    if (isInternational && paymentMethod === 'momo') {
      toast.error('Mobile Money is available for Ghana only. Please use Card Payment for international orders.');
      return false;
    }

    if (paymentMethod === 'momo') {
      if (!selectedMomoProvider) {
        toast.error('Please select a mobile money provider');
        return false;
      }
      if (!momoNumber) {
        toast.error('Please enter your mobile money number');
        return false;
      }
      if (!validateGhanaPhone(momoNumber)) {
        toast.error('Please enter a valid 10-digit mobile money number');
        return false;
      }
    }

    return true;
  };

  const handleContinue = () => {
    if (activeStep === 1) {
      if (!validateShippingForm()) return;
      setActiveStep(2);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (activeStep === 2) {
      if (!validatePaymentForm()) return;
      setActiveStep(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

 // Improved Paystack payment handler
  // Tracks an order created by the pre-charge sync when the page arrived
  // without a pre-created order (direct /checkout navigation). The success
  // handler below resolves through this so a second order is never created
  // for the same charge.
  const ensuredOrderIdRef = useRef<number | null>(null);

  // Sync the destination address to the server BEFORE charging so the booked
  // totalAmount already carries authoritative shipping (per-vendor
  // eligibility + GHS carrier resolution) and quoted == charged == verified.
  // Returns the authoritative total (GHS) or null when it cannot be
  // established — the caller must not charge in that case.
  const syncAddressTotals = async (): Promise<number | null> => {
    const addressPayload = {
      shippingAddress: {
        ...effectiveShippingAddress,
        deliveryMethod,
        pickupStation: deliveryMethod === 'pickup' ? pickupStation : '',
      },
      billingAddress: sameAsShipping ? { ...effectiveShippingAddress } : billingAddress,
    };
    try {
      const targetId = preOrderId ?? ensuredOrderIdRef.current;
      if (targetId) {
        // A charge already initiated for this order freezes its totals (the
        // server rejects country changes past this point); charge the booked
        // figure instead of re-syncing.
        if (serverOrder?.paymentReference) {
          const booked = Number(serverOrder.totalAmount);
          return Number.isFinite(booked) && booked > 0 ? booked : null;
        }
        const updated = await updateOrder({ orderId: targetId, ...addressPayload }).unwrap() as unknown as {
          order?: { id?: unknown; totalAmount?: unknown }; totalAmount?: unknown; id?: unknown;
        };
        const synced = Number(updated?.order?.totalAmount ?? updated?.totalAmount ?? NaN);
        return Number.isFinite(synced) && synced > 0 ? synced : null;
      }
      if (cartItems.length === 0) return null;
      const created = await createOrder({
        ...addressPayload,
        items: cartItems.map((item) => ({
          name: (item as { title?: unknown; name?: unknown }).title ?? (item as { name?: unknown }).name,
          qty: (item as { quantity?: unknown; qty?: unknown }).quantity ?? (item as { qty?: unknown }).qty ?? 1,
          image: (item as { img?: unknown; image?: unknown }).img ?? (item as { image?: unknown }).image ?? null,
          price: (item as { price?: unknown }).price,
          product: (item as { id?: unknown; product?: unknown; productId?: unknown }).id
            ?? (item as { product?: unknown }).product ?? (item as { productId?: unknown }).productId,
          // No variant fields: Kente is sold as the seller's packaged piece
          // and the server records its length from the product.
        })),
      } as unknown as Record<string, unknown>).unwrap() as unknown as {
        order?: { id?: unknown; totalAmount?: unknown }; id?: unknown; totalAmount?: unknown;
      };
      const newId = Number(created?.order?.id ?? created?.id ?? NaN);
      const synced = Number(created?.order?.totalAmount ?? created?.totalAmount ?? NaN);
      if (!Number.isInteger(newId) || newId <= 0 || !Number.isFinite(synced) || synced <= 0) return null;
      ensuredOrderIdRef.current = newId;
      return synced;
    } catch (err) {
      const e = err as { data?: { message?: string; code?: string } } | undefined;
      toast.error(e?.data?.message || 'Could not confirm the order total. Please check the destination and try again.');
      return null;
    }
  };

  // Referral earnings (REFERRAL_SYSTEM_DESIGN.md R13): pay the WHOLE order
  // from the wallet. Final — the server refuses cancellation refunds for it.
  const { data: myReferrals } = useGetMyReferralsQuery();
  const [payOrderWithEarnings, { isLoading: payingWithEarnings }] = usePayOrderWithEarningsMutation();
  const [acceptEarningsFinal, setAcceptEarningsFinal] = useState(false);
  const earningsBalance = Number(myReferrals?.wallet?.balance ?? 0);
  const canPayWithEarnings = Number.isFinite(payableTotal) && payableTotal > 0 && earningsBalance >= payableTotal
    && !serverOrder?.paymentReference;

  const payWithEarnings = async () => {
    if (!acceptEarningsFinal) {
      toast.error('Please confirm that orders paid with referral earnings cannot be refunded.');
      return;
    }
    if (deliveryMethod === 'home' && isInternational && shippingEligibility?.supported !== true) {
      toast.error(shippingEligibility?.message || 'Checking shipping availability for this destination…');
      return;
    }
    const synced = await syncAddressTotals();
    if (synced === null) return;
    if (earningsBalance < synced) {
      toast.error('Your referral earnings do not cover the full order total.');
      return;
    }
    const orderId = preOrderId ?? ensuredOrderIdRef.current;
    if (!orderId) return;
    try {
      await payOrderWithEarnings({ orderId, acceptFinal: true }).unwrap();
      clearCart();
      toast.success('Order paid with your referral earnings');
      navigate(`/order/${orderId}`);
    } catch (err) {
      toast.error((err as { data?: { message?: string } })?.data?.message || 'Payment with referral earnings failed');
    }
  };

  // Store credit (gift cards, Phase 3 Step 7): pay the WHOLE order from store
  // credit. Final — not refundable to cash. Mirrors referral earnings.
  const { data: storeCredit } = useGetStoreCreditQuery();
  const [payOrderWithStoreCredit, { isLoading: payingWithCredit }] = usePayOrderWithStoreCreditMutation();
  const [acceptCreditFinal, setAcceptCreditFinal] = useState(false);
  const storeCreditBalance = Number(storeCredit?.balance ?? 0);
  const canPayWithCredit = Number.isFinite(payableTotal) && payableTotal > 0 && storeCreditBalance >= payableTotal
    && !serverOrder?.paymentReference;
  // Split: partial store credit + Paystack for the remainder.
  const [applyStoreCredit] = useApplyStoreCreditToOrderMutation();
  const [useSplitCredit, setUseSplitCredit] = useState(false);
  const appliedCreditRef = useRef<number>(0);
  const canSplitWithCredit = Number.isFinite(payableTotal) && payableTotal > 0
    && storeCreditBalance > 0 && storeCreditBalance < payableTotal && !serverOrder?.paymentReference;

  const payWithStoreCredit = async () => {
    if (!acceptCreditFinal) {
      toast.error('Please confirm that orders paid with store credit cannot be refunded to cash.');
      return;
    }
    if (deliveryMethod === 'home' && isInternational && shippingEligibility?.supported !== true) {
      toast.error(shippingEligibility?.message || 'Checking shipping availability for this destination…');
      return;
    }
    const synced = await syncAddressTotals();
    if (synced === null) return;
    if (storeCreditBalance < synced) {
      toast.error('Your store credit does not cover the full order total.');
      return;
    }
    const orderId = preOrderId ?? ensuredOrderIdRef.current;
    if (!orderId) return;
    try {
      await payOrderWithStoreCredit({ orderId, acceptFinal: true }).unwrap();
      clearCart();
      toast.success('Order paid with your store credit');
      navigate(`/order/${orderId}`);
    } catch (err) {
      toast.error((err as { data?: { message?: string } })?.data?.message || 'Payment with store credit failed');
    }
  };

  const payWithPaystack = async () => {
    // 🌍 Fail-closed + amount-freeze guards: never initialize a charge for an
    // unsupported/unresolved international destination, and never silently
    // charge a moved total.
    if (deliveryMethod === 'home' && isInternational && shippingEligibility?.supported !== true) {
      toast.error(shippingEligibility?.message || 'Checking shipping availability for this destination…');
      return;
    }
    if (payableAmountChanged) {
      toast.error('Order total changed. Please refresh the page to re-initialize payment safely.');
      return;
    }
    // Validate Paystack is loaded
    if (!hasPaystack()) {
      toast.error('Payment system not loaded. Please refresh the page.');
      return;
    }

    // Validate configuration
    if (!paystackPublicKey || paystackPublicKey.includes('xxxx')) {
      toast.error('Payment system not configured properly. Please contact support.');
      return;
    }

    setIsProcessing(true);

    // Authoritative pre-charge sync: the server re-books shipping/totals for
    // the destination (and enforces vendor eligibility). Charge exactly that
    // figure and re-baseline the freeze to it — the baseline always tracks
    // the last server-confirmed total, so only SILENT moves trip the guard.
    const syncedTotal = await syncAddressTotals();
    if (syncedTotal === null || !Number.isFinite(syncedTotal) || syncedTotal <= 0) {
      if (syncedTotal !== null) toast.error('Invalid payment amount');
      setIsProcessing(false);
      return;
    }
    initialPayableRef.current = syncedTotal;
    let chargePesewas = Math.round(syncedTotal * 100);

    // Split payment: apply store credit, then charge Paystack for the remainder.
    // The server's amount check subtracts orders.storeCreditApplied, so the
    // reduced charge reconciles exactly.
    if (useSplitCredit && appliedCreditRef.current === 0) {
      const scOrderId = preOrderId ?? ensuredOrderIdRef.current;
      if (scOrderId) {
        try {
          const r = await applyStoreCredit({ orderId: scOrderId }).unwrap();
          if (r.coversFull) {
            await payOrderWithStoreCredit({ orderId: scOrderId, acceptFinal: true }).unwrap();
            clearCart();
            toast.success('Order paid with your store credit');
            navigate(`/order/${scOrderId}`);
            return;
          }
          if (typeof r.applied === 'number') {
            appliedCreditRef.current = r.applied;
            chargePesewas = Math.round(Math.max(0, syncedTotal - r.applied) * 100);
          }
        } catch (scErr) {
          toast.error((scErr as { data?: { message?: string } })?.data?.message || 'Could not apply store credit');
          setIsProcessing(false);
          return;
        }
      }
    } else if (appliedCreditRef.current > 0) {
      // Credit already applied on a prior attempt — charge the remainder.
      chargePesewas = Math.round(Math.max(0, syncedTotal - appliedCreditRef.current) * 100);
    }

    try {
      const paystack = makePaystackPopup();

      const config = {
        key: paystackPublicKey,
        email: effectiveShippingAddress.email,
        // Charge the pre-charge server sync total (authoritative shipping
        // included) minus any store credit applied, never raw localStorage prices.
        amount: chargePesewas,
        currency: "GHS",
        ref: `ORDER_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        channels: paymentMethod === 'momo' 
          ? ['mobile_money'] 
          : paymentMethod === 'card' 
            ? ['card'] 
            : ['card', 'mobile_money'],
        metadata: {
          orderId: orderIdParam || null,
          custom_fields: [
            {
              display_name: 'Customer Name',
              variable_name: 'customer_name',
              value: `${effectiveShippingAddress.firstName} ${effectiveShippingAddress.lastName}`
            },
            {
              display_name: 'Phone Number',
              variable_name: 'phone_number',
              value: effectiveShippingAddress.phone
            },
            {
              display_name: 'Mobile Money Number',
              variable_name: 'momo_number',
              value: momoNumber || 'N/A'
            },
            {
              display_name: 'Provider',
              variable_name: 'provider',
              value: selectedMomoProvider || 'card'
            }
          ]
        },
        onSuccess: (transaction: PaystackResponse) => {
 console.log(" Payment success:", transaction);
          handlePaystackSuccess(transaction);
        },
        onCancel: () => {
 console.log(" Payment cancelled");
          handlePaystackClose();
        },
      };

      paystack.newTransaction(config);
    } catch (error) {
      console.error('Paystack initialization error:', error);
      toast.error('Failed to initialize payment. Please try again.');
      setIsProcessing(false);
    }
  };

 // Improved success handler with better error handling
  const handlePaystackSuccess = async (response: PaystackResponse) => {
    setIsProcessing(true);

    // Handle different response formats from Paystack
    const reference = response.reference || response.trxref || response.transaction;
    if (!reference) {
      console.error('Payment reference missing from Paystack response:', response);
      toast.error('Payment reference not found');
      setIsProcessing(false);
      return;
    }

 // The charge SUCCEEDED — persist the reference IMMEDIATELY (in-memory
    // ref + sessionStorage keyed by order id). If the follow-up PUT/verify
    // throws, the catch below retries with this SAME reference instead of
    // discarding it (a discarded reference is what invites a double charge).
    pendingPaymentRef.current = reference;
    savePendingPaymentRef(preOrderId, reference);

    // Hoisted so the catch block can still navigate/verify with it.
    // Falls back to the order created by the pre-charge sync when the page
    // arrived without a pre-created order — never create a second order.
    let orderId = preOrderId ?? ensuredOrderIdRef.current;

    try {
      // SECURITY FIX (V-01): The coupon has already been applied to the server
      // order via PUT /api/orders/:id {couponCode}. The server's totalAmount is
      // now the NET amount. We only need to attach the payment reference and
      // shipping/billing addresses. Do NOT send couponCode or discount again —
      // the server will verify the paid amount matches its booked totalAmount.
      const orderData = {
        shippingAddress: {
          ...effectiveShippingAddress,
          deliveryMethod,
          pickupStation: deliveryMethod === 'pickup' ? pickupStation : '',
        },
        billingAddress: sameAsShipping ? { ...effectiveShippingAddress } : billingAddress,
        paymentMethod: paymentMethod === 'momo' 
          ? `Mobile Money (${selectedMomoProvider?.toUpperCase()})` 
          : 'Card Payment',
        paymentReference: reference,
        paymentResult: {
          id: reference,
          status: response.status || 'success',
          update_time: new Date().toISOString(),
          email_address: effectiveShippingAddress.email
        },
        notes: paymentMethod === 'momo' ? `Mobile Number: ${momoNumber}` : null
      };

      // 1) Attach the Paystack payment reference to the order FIRST — before any
      // verification call. This is what lets the Paystack webhook (and the
      // verify-paystack fallback) match the order by its paymentReference and
      // mark it 'paid'. If we verify first and the reference is never attached
      // (e.g. a missing order id), the order stays 'pending' forever even
      // though the customer was charged.
      if (orderId) {
        // Update the pre-created order (created by CartPage) with the payment
        // reference so the Paystack webhook can match and confirm it. RTK (not
        // raw axios) so the useGetOrderByIdQuery cache invalidates instead of
        // rendering the stale pre-payment order.
        const updated = await updateOrder({ orderId, ...orderData }).unwrap() as unknown as {
          order?: { id?: unknown }; id?: unknown;
        };
        orderId = Number(updated.order?.id || updated.id || orderId) || orderId;
      } else {
        // Fallback: no pre-created order, create one now.
        // paymentStatus is NOT set by the client - the backend always stores it
        // as "pending" and only the Paystack webhook (or an admin) marks it paid.
        const created = await createOrder(orderData as unknown as Record<string, unknown>).unwrap() as unknown as {
          order?: { id?: unknown; _id?: unknown }; id?: unknown; _id?: unknown;
        };
        orderId = Number(created.order?.id || created.order?._id || created.id || created._id) || orderId;
        if (Number.isInteger(orderId) && (orderId as number) > 0) ensuredOrderIdRef.current = orderId;
      }

      // 2) Verify payment on backend. Now that the order carries the reference,
      // the verify-paystack fallback can find it and confirm it as paid even if
      // the webhook was delayed/missed.
      const verifyResponse = await axios.post('/api/payments/verify-paystack', {
        reference: reference
      });

      if (verifyResponse.data.status === 'success') {
        // Confirmed — drop the persisted reference.
        pendingPaymentRef.current = null;
        clearPendingPaymentRef(preOrderId);

 toast.success(' Payment successful! Order created.');
        clearCart();
        
        // Navigate to order page
        if (orderId) {
          navigate(`/order/${orderId}`);
        } else {
          navigate('/orders');
        }
      } else {
        throw new Error('Payment verification failed');
      }
    } catch (error) {
      console.error('Order creation error:', error);

      // The customer has already been charged. Retry verification with the
      // SAME persisted reference before showing any error; a fresh reference
      // (i.e. a second charge) is never generated from here.
      const savedReference = pendingPaymentRef.current || readPendingPaymentRef(preOrderId);
      if (savedReference) {
        try {
          const retryResponse = await axios.post('/api/payments/verify-paystack', {
            reference: savedReference,
          });
          if (retryResponse.data?.status === 'success') {
            pendingPaymentRef.current = null;
            clearPendingPaymentRef(preOrderId);

 toast.success(' Payment successful! Order confirmed.');
            clearCart();
            navigate(orderId ? `/order/${orderId}` : '/orders');
            return;
          }
        } catch (retryError) {
          console.error('Payment re-verification failed:', retryError);
        }

        // Re-verification did not confirm it either: tell the user the truth
        // and explicitly do NOT invite a re-payment.
        toast.error(PAYMENT_CONFIRMATION_DELAYED_MESSAGE);
        setIsProcessing(false);
        return;
      }

      const apiErr = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
      const errorMessage = apiErr?.response?.data?.message || apiErr?.message || 'Failed to create order after payment';
      toast.error(errorMessage);
      
      // Don't navigate away on error
      setIsProcessing(false);
    }
  };

  const handlePaystackClose = () => {
    toast.info('Payment cancelled. You can try again when ready.');
    setIsProcessing(false);
  };

  // Handle mobile money number input with auto-detection
  const handleMomoNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value.replace(/\D/g, '').substring(0, 10);
    setMomoNumber(value);
    
    if (value.length >= 3) {
      const detected = detectMomoProvider(value);
      if (detected && !selectedMomoProvider) {
        setSelectedMomoProvider(detected);
        const providerName = momoProviders.find(p => p.id === detected)?.name;
        toast.info(`Detected ${providerName}`, { autoClose: 2000 });
      }
    }
  };

  const renderShippingStep = () => (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-xl p-6 shadow-xs border">
        <h3 className="text-xl font-semibold mb-4 flex items-center">
          <FaTruck className="mr-3 text-blue-600" /> Delivery Method
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => setDeliveryMethod('home')}
            className={`flex items-start gap-3 p-4 border-2 rounded-xl text-left transition ${
              deliveryMethod === 'home'
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-900/20'
                : 'border-gray-200 dark:border-gray-700 hover:border-blue-300'
            }`}
          >
            <FaTruck className="text-2xl text-blue-600 mt-1" />
            <span>
              <span className="block font-semibold text-gray-900 dark:text-white">Door-to-door delivery</span>
              <span className="text-sm text-gray-500 dark:text-gray-400">We deliver straight to your address</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => setDeliveryMethod('pickup')}
            className={`flex items-start gap-3 p-4 border-2 rounded-xl text-left transition ${
              deliveryMethod === 'pickup'
                ? 'border-blue-600 bg-blue-50 dark:bg-blue-900/20'
                : 'border-gray-200 dark:border-gray-700 hover:border-blue-300'
            }`}
          >
            <FaMapMarkerAlt className="text-2xl text-blue-600 mt-1" />
            <span>
              <span className="block font-semibold text-gray-900 dark:text-white">Pickup at station</span>
              <span className="text-sm text-gray-500 dark:text-gray-400">Collect from a pickup station near you</span>
            </span>
          </button>
        </div>

        {deliveryMethod === 'pickup' && (
          <div className="mt-5">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Select Pickup Station *</label>
            <select
              value={pickupStation}
              onChange={(e) => setPickupStation(e.target.value)}
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
              required
            >
              <option value="">Choose a station near you</option>
              {PICKUP_STATIONS.map((station) => (
                <option key={station.name} value={`${station.name} — ${station.town}, ${station.region}`}>
                  {station.name} — {station.town}, {station.region}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              You'll be notified when your order is ready for collection at the station.
            </p>
          </div>
        )}
      </div>

      {deliveryMethod === 'home' && (
        <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-xl p-6 shadow-xs border">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Destination country *</label>
          <select
            value={destinationCode}
            onChange={(e) => setIntlAddress((prev) => ({ ...prev, countryCode: normalizeDestinationCode(e.target.value) ?? 'GH', region: '', postalCode: '' }))}
            className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
            aria-label="Destination country"
          >
            {(Object.keys(DESTINATION_NAMES) as Array<keyof typeof DESTINATION_NAMES>).map((code) => (
              <option key={code} value={code}>{DESTINATION_NAMES[code]}</option>
            ))}
          </select>
          {isInternational ? (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              International delivery — charged in GHS via Paystack. The total is confirmed with the server before payment and includes the carrier shipping for your destination.
            </p>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              Ghana delivery — choose another destination to use the international address form.
            </p>
          )}
        </div>
      )}

      <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-xl p-6 shadow-xs border">
        {deliveryMethod === 'pickup' ? (
          <h3 className="text-xl font-semibold mb-6 flex items-center">
            <FaUser className="mr-3 text-blue-600" /> Your Contact Details
          </h3>
        ) : (
          <h3 className="text-xl font-semibold mb-6 flex items-center">
            <FaTruck className="mr-3 text-blue-600" /> Shipping Address
          </h3>
        )}
        {isInternational ? (
          <div>
            <InternationalAddressForm value={intlAddress} onChange={setIntlAddress} />
            {isInternational && shippingEligibility && !shippingEligibility.supported && (
              <p className="text-red-500 text-sm mt-3" role="alert">{shippingEligibility.message || 'Shipping is not available to this destination'}</p>
            )}
            {isInternational && shippingEligibility === null && deliveryMethod === 'home' && (
              <p className="text-xs text-gray-500 mt-2" role="status">Checking shipping availability for this destination…</p>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">First Name *</label>
            <input
              type="text"
              value={shippingAddress.firstName}
              onChange={(e) => updateShippingAddress('firstName', e.target.value)}
              onBlur={() => validateField('firstName', shippingAddress.firstName)}
              className={`w-full px-4 py-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white ${
                fieldErrors.firstName ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'
              }`}
              aria-label="First Name"
              aria-required="true"
              aria-invalid={fieldErrors.firstName ? 'true' : 'false'}
              required
            />
            {fieldErrors.firstName && (
              <p className="text-red-500 text-xs mt-1" role="alert">{fieldErrors.firstName}</p>
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Last Name *</label>
            <input
              type="text"
              value={shippingAddress.lastName}
              onChange={(e) => updateShippingAddress('lastName', e.target.value)}
              onBlur={() => validateField('lastName', shippingAddress.lastName)}
              className={`w-full px-4 py-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white ${
                fieldErrors.lastName ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'
              }`}
              aria-label="Last Name"
              aria-required="true"
              required
            />
            {fieldErrors.lastName && (
              <p className="text-red-500 text-xs mt-1" role="alert">{fieldErrors.lastName}</p>
            )}
          </div>
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Email Address *</label>
            <input
              type="email"
              value={shippingAddress.email}
              onChange={(e) => updateShippingAddress('email', e.target.value)}
              onBlur={() => validateField('email', shippingAddress.email)}
              className={`w-full px-4 py-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white ${
                fieldErrors.email ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'
              }`}
              aria-label="Email Address"
              aria-required="true"
              required
            />
            {fieldErrors.email && (
              <p className="text-red-500 text-xs mt-1" role="alert">{fieldErrors.email}</p>
            )}
          </div>
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Phone Number *</label>
            <input
              type="tel"
              value={shippingAddress.phone}
              onChange={(e) => updateShippingAddress('phone', e.target.value)}
              onBlur={() => validateField('phone', shippingAddress.phone)}
              placeholder="+233 XX XXX XXXX or 0XX XXX XXXX"
              className={`w-full px-4 py-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white ${
                fieldErrors.phone ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'
              }`}
              aria-label="Phone Number"
              aria-required="true"
              required
            />
            {fieldErrors.phone && (
              <p className="text-red-500 text-xs mt-1" role="alert">{fieldErrors.phone}</p>
            )}
          </div>
          {deliveryMethod === 'home' && (
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Address *</label>
              <input
                type="text"
                value={shippingAddress.address}
                onChange={(e) => updateShippingAddress('address', e.target.value)}
                onBlur={() => validateField('address', shippingAddress.address)}
                placeholder="Street address, P.O. box, company name"
                className={`w-full px-4 py-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white ${
                  fieldErrors.address ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'
                }`}
                required
              />
              {fieldErrors.address && (
                <p className="text-red-500 text-xs mt-1" role="alert">{fieldErrors.address}</p>
              )}
            </div>
          )}
          {deliveryMethod === 'home' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">City *</label>
              <input
                type="text"
                value={shippingAddress.city}
                onChange={(e) => updateShippingAddress('city', e.target.value)}
                onBlur={() => validateField('city', shippingAddress.city)}
                className={`w-full px-4 py-3 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white ${
                  fieldErrors.city ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'
                }`}
                required
              />
              {fieldErrors.city && (
                <p className="text-red-500 text-xs mt-1" role="alert">{fieldErrors.city}</p>
              )}
            </div>
          )}
          {deliveryMethod === 'home' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Region *</label>
              <select
                value={shippingAddress.region}
                onChange={(e) => updateShippingAddress('region', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                required
              >
                <option value="">Select Region</option>
                {ghanaRegions.map((region) => (
                  <option key={region} value={region}>{region}</option>
                ))}
              </select>
            </div>
          )}
          {deliveryMethod === 'home' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Postal Code</label>
              <input
                type="text"
                value={shippingAddress.postalCode}
                onChange={(e) => updateShippingAddress('postalCode', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Country</label>
            <input
              type="text"
              value={shippingAddress.country}
              disabled
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400"
            />
          </div>
        </div>
        )}
      </div>

      <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-xl p-6 shadow-xs border">
        <h3 className="text-xl font-semibold mb-4 flex items-center">
          <FaMapMarkerAlt className="mr-3 text-green-600" /> Billing Address
        </h3>
        <div className="mb-4">
          <label className="flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={sameAsShipping}
              onChange={(e) => {
                setSameAsShipping(e.target.checked);
                if (e.target.checked) {
                  setBillingAddress({ ...shippingAddress });
                }
              }}
              className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="ml-2 text-sm text-gray-700">Same as shipping address</span>
          </label>
        </div>
        
        {!sameAsShipping && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">First Name *</label>
              <input
                type="text"
                value={billingAddress.firstName}
                onChange={(e) => updateBillingAddress('firstName', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Last Name *</label>
              <input
                type="text"
                value={billingAddress.lastName}
                onChange={(e) => updateBillingAddress('lastName', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                required
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Address *</label>
              <input
                type="text"
                value={billingAddress.address}
                onChange={(e) => updateBillingAddress('address', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">City *</label>
              <input
                type="text"
                value={billingAddress.city}
                onChange={(e) => updateBillingAddress('city', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Region *</label>
              <select
                value={billingAddress.region}
                onChange={(e) => updateBillingAddress('region', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                required
              >
                <option value="">Select Region</option>
                {ghanaRegions.map((region) => (
                  <option key={`billing-${region}`} value={region}>{region}</option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderPaymentStep = () => (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-xl p-6 shadow-xs border">
        <h3 className="text-xl font-semibold mb-6 flex items-center">
          <FaShieldAlt className="mr-3 text-[#92400e]" /> Payment Method
        </h3>

        {isInternational && (
          <div className="bg-blue-50 rounded-xl p-4 border border-blue-200 mb-4">
            <p className="text-sm text-blue-800">
              International order — Mobile Money is Ghana-only. Please pay by card; you will be charged in GHS via Paystack.
            </p>
          </div>
        )}

        {/* Mobile Money is how most Ghanaians pay: shown first (and preselected) for Ghana orders. */}
        <div className="flex flex-col gap-4">
          <div
            onClick={() => setPaymentMethod('card')}
            className={`p-4 border-2 rounded-xl cursor-pointer transition-all hover:scale-[1.02] ${
              paymentMethod === 'card' ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <input
                  type="radio"
                  checked={paymentMethod === 'card'}
                  onChange={() => setPaymentMethod('card')}
                  className="mr-3"
                />
                <FaCreditCard className="text-blue-500 mr-3 text-lg" />
                <span className="font-medium">Card Payment</span>
              </div>
              <span className="text-sm text-gray-500">Visa, Mastercard, Verve</span>
            </div>
          </div>

          <div className={`flex flex-col gap-4 ${isInternational ? '' : 'order-first'}`}>
          <div
            onClick={() => setPaymentMethod('momo')}
            className={`p-4 border-2 rounded-xl cursor-pointer transition-all hover:scale-[1.02] ${
              paymentMethod === 'momo' ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <input
                  type="radio"
                  checked={paymentMethod === 'momo'}
                  onChange={() => setPaymentMethod('momo')}
                  className="mr-3"
                />
                <FaMobileAlt className="text-green-500 mr-3 text-lg" />
                <span className="font-medium">Mobile Money</span>
                {!isInternational && (
                  <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300">
                    Most popular in Ghana
                  </span>
                )}
              </div>
              <span className="text-sm text-gray-500">MTN, Telecel, AirtelTigo</span>
            </div>
          </div>

          {paymentMethod === 'momo' && (
            <div className="ml-8 space-y-4 p-4 bg-gray-50 dark:bg-gray-700 rounded-lg">
              <div className="grid grid-cols-2 gap-3">
                {momoProviders.map((provider) => (
                  <div
                    key={provider.id}
                    onClick={() => setSelectedMomoProvider(provider.id)}
                    className={`p-3 border-2 rounded-lg cursor-pointer transition-all ${
                      selectedMomoProvider === provider.id ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <div className={`w-8 h-8 rounded-full ${provider.color} flex items-center justify-center text-white text-xs font-bold`}>
                        {provider.short}
                      </div>
                      <div>
                        <p className="text-sm font-medium">{provider.name}</p>
                        <p className="text-xs text-gray-500">{provider.prefix.join(', ')}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {selectedMomoProvider && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Mobile Number *</label>
                  <input
                    type="tel"
                    value={formatPhoneNumber(momoNumber)}
                    onChange={handleMomoNumberChange}
                    placeholder="024 XXX XXXX"
                    maxLength={12}
                    className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-800 dark:text-white"
                  />
                  <p className="text-xs text-gray-500 mt-2">Enter the mobile money number you want to pay with</p>
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>

      <div className="bg-gradient-to-r from-green-50 to-emerald-50 rounded-xl p-4 border border-green-200">
        <div className="flex items-center gap-2">
          <FaLock className="w-5 h-5 text-green-600" />
          <p className="text-sm text-green-800">
            Secured by Paystack. Your payment information is encrypted and secure.
          </p>
        </div>
      </div>
    </div>
  );

  const renderReviewStep = () => (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-xl p-6 shadow-xs border">
        <h3 className="text-xl font-semibold mb-4">Review Your Order</h3>
        <div className="space-y-4">
          <div>
            <h4 className="font-medium text-gray-900 dark:text-white mb-2">Shipping Address</h4>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {deliveryMethod === 'pickup' ? (
                <>
                  {shippingAddress.firstName} {shippingAddress.lastName}<br />
                  {shippingAddress.email}<br />
                  {shippingAddress.phone}<br />
                  <span className="font-medium text-blue-600 dark:text-blue-400">Pickup at: {pickupStation}</span>
                </>
              ) : isInternational ? (
                <>
                  {effectiveShippingAddress.firstName} {effectiveShippingAddress.lastName}<br />
                  {effectiveShippingAddress.email}<br />
                  {effectiveShippingAddress.phone}<br />
                  {intlAddress.addressLine1}<br />
                  {intlAddress.city}{intlAddress.region ? `, ${intlAddress.region}` : ''} {intlAddress.postalCode}<br />
                  {DESTINATION_NAMES[destinationCode] ?? destinationCode}
                </>
              ) : (
                <>
                  {shippingAddress.firstName} {shippingAddress.lastName}<br />
                  {shippingAddress.email}<br />
                  {shippingAddress.phone}<br />
                  {shippingAddress.address}<br />
                  {shippingAddress.city}, {shippingAddress.region}<br />
                  {shippingAddress.country}
                </>
              )}
            </p>
          </div>
          <div>
            <h4 className="font-medium text-gray-900 dark:text-white mb-2">Payment Method</h4>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {paymentMethod === 'momo' && `Mobile Money - ${selectedMomoProvider?.toUpperCase()}`}
              {paymentMethod === 'card' && 'Card Payment (Visa, Mastercard, Verve)'}
            </p>
          </div>
          <div>
            <h4 className="font-medium text-gray-900 dark:text-white mb-2">Order Items</h4>
            <div className="space-y-2">
              {cartItems.map((item, index) => (
                <div key={`review-item-${item.id}-${index}`} className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-300">{item.name} x {item.quantity}</span>
                  <span className="font-medium">{formatCedi((item.price * item.quantity))}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {!isPaystackLoaded && (
        <div className="bg-yellow-50 rounded-xl p-4 border border-yellow-200">
          <div className="flex items-center gap-2">
            <FaExclamationTriangle className="w-5 h-5 text-yellow-600" />
            <p className="text-sm text-yellow-800">
              Loading payment system... Please wait.
            </p>
          </div>
        </div>
      )}

      <div className="bg-blue-50 rounded-xl p-6 border border-blue-200">
        <div className="flex items-start gap-3 mb-4">
          <FaShieldAlt className="w-6 h-6 text-blue-600 mt-1" />
          <div>
            <h4 className="font-semibold text-blue-900 mb-1">Secure Payment with Paystack</h4>
            <p className="text-sm text-blue-700">
              Click the button below to complete your payment securely through Paystack.
              You'll be redirected to enter your card or mobile money details.
            </p>
          </div>
        </div>
        
        {payableAmountChanged && (
          <div className="bg-red-50 rounded-xl p-4 border border-red-200 mb-4">
            <p className="text-sm text-red-800">
              Order total changed after payment was initialized. Please refresh the page to re-initialize payment safely — the previous amount will not be charged.
            </p>
          </div>
        )}
        {isInternational && shippingEligibility && !shippingEligibility.supported && (
          <div className="bg-red-50 rounded-xl p-4 border border-red-200 mb-4">
            <p className="text-sm text-red-800">
              {shippingEligibility.message || 'Shipping is not available to this destination.'}
            </p>
          </div>
        )}
        {deliveryMethod === 'home' && isInternational && shippingEligibility === null && (
          <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 mb-4">
            <p className="text-sm text-gray-600" role="status">
              Checking shipping availability for this destination…
            </p>
          </div>
        )}
        <button
          onClick={payWithPaystack}
          disabled={isProcessing || !isPaystackLoaded || payableAmountChanged || Boolean(deliveryMethod === 'home' && isInternational && shippingEligibility?.supported !== true)}
          className={`w-full py-4 rounded-lg font-semibold text-white transition-all ${
            isProcessing || !isPaystackLoaded || payableAmountChanged || Boolean(deliveryMethod === 'home' && isInternational && shippingEligibility?.supported !== true)
              ? 'bg-gray-400 cursor-not-allowed'
              : 'bg-green-600 hover:bg-green-700 transform hover:scale-[1.02]'
          }`}
        >
          {isProcessing ? (
            <span className="flex items-center justify-center gap-2">
              <FaClock className="animate-spin" />
              Processing Payment...
            </span>
          ) : !isPaystackLoaded ? (
            'Loading Payment System...'
          ) : (
            shownPayable === null ? 'Pay' : `Pay ${formatCedi(shownPayable)}`
          )}
        </button>

        {canPayWithEarnings && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
            <p className="text-sm text-amber-900">
              You have {formatCedi(earningsBalance)} in referral earnings — enough to pay this whole order.
            </p>
            <label className="flex items-start gap-2 text-sm text-amber-900">
              <input type="checkbox" checked={acceptEarningsFinal} onChange={(e) => setAcceptEarningsFinal(e.target.checked)} className="mt-1" />
              I understand that an order paid with referral earnings is final and cannot be cancelled or refunded.
            </label>
            <button
              onClick={payWithEarnings}
              disabled={payingWithEarnings || isProcessing || !acceptEarningsFinal}
              className="w-full py-3 rounded-lg font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:bg-gray-400 disabled:cursor-not-allowed"
            >
              {payingWithEarnings ? 'Paying…' : shownPayable === null ? 'Pay with referral earnings' : `Pay ${formatCedi(shownPayable)} with referral earnings`}
            </button>
          </div>
        )}

        {canSplitWithCredit && (
          <label className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 cursor-pointer">
            <input type="checkbox" checked={useSplitCredit} onChange={(e) => setUseSplitCredit(e.target.checked)} className="mt-1" />
            <span>Use my {formatCedi(storeCreditBalance)} store credit and pay the rest by card/MoMo.</span>
          </label>
        )}

        {canPayWithCredit && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
            <p className="text-sm text-emerald-900">
              You have {formatCedi(storeCreditBalance)} in store credit — enough to pay this whole order.
            </p>
            <label className="flex items-start gap-2 text-sm text-emerald-900">
              <input type="checkbox" checked={acceptCreditFinal} onChange={(e) => setAcceptCreditFinal(e.target.checked)} className="mt-1" />
              I understand that an order paid with store credit is final and cannot be refunded to cash.
            </label>
            <button
              onClick={payWithStoreCredit}
              disabled={payingWithCredit || isProcessing || !acceptCreditFinal}
              className="w-full py-3 rounded-lg font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-400 disabled:cursor-not-allowed"
            >
              {payingWithCredit ? 'Paying…' : shownPayable === null ? 'Pay with store credit' : `Pay ${formatCedi(shownPayable)} with store credit`}
            </button>
          </div>
        )}

        <p className="text-xs text-center text-gray-500 mt-3">
          By completing this purchase, you agree to our terms and conditions
        </p>
      </div>
    </div>
  );

  // Show loading if processing payment
  if (isProcessing) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-[#fbeacb] flex items-center justify-center dark:from-gray-950 dark:via-gray-900 dark:to-gray-800">
        <div className="text-center bg-white dark:bg-gray-800 p-8 rounded-2xl shadow-xl">
          <div className="w-16 h-16 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">Processing Your Payment</h3>
          <p className="text-gray-600 dark:text-gray-300">Please do not close this window or press the back button</p>
          <div className="mt-6 flex items-center justify-center gap-2 text-sm text-gray-500">
            <FaLock className="text-green-500" />
            <span>Secured by Paystack</span>
          </div>
        </div>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-[#fbeacb] flex items-center justify-center dark:from-gray-950 dark:via-gray-900 dark:to-gray-800">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600 dark:text-gray-300">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-[#fbeacb] p-4 dark:from-gray-950 dark:via-gray-900 dark:to-gray-800">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center gap-4 mb-8">
          <button 
            onClick={() => navigate(-1)}
            className="p-3 rounded-full bg-white dark:bg-gray-800 shadow-lg hover:shadow-xl transition-shadow"
            aria-label="Go back"
          >
            <FaArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Checkout</h1>
            <p className="text-gray-600 dark:text-gray-300">Complete your purchase securely with Paystack</p>
          </div>
        </div>

        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            {steps.map((step, index) => {
              const Icon = step.icon;
              return (
                <div key={step.id} className="flex items-center">
                  <div className={`flex items-center justify-center w-10 h-10 rounded-full border-2 transition-all ${
                    activeStep >= step.id ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300 dark:border-gray-600 text-gray-300 dark:text-gray-600'
                  }`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className={`ml-2 text-sm font-medium ${
                    activeStep >= step.id ? 'text-blue-600' : 'text-gray-500'
                  }`}>
                    {step.name}
                  </span>
                  {index < steps.length - 1 && (
                    <div className={`w-24 h-0.5 mx-4 transition-all ${
                      activeStep > step.id ? 'bg-blue-600' : 'bg-gray-300'
                    }`} />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2">
            {activeStep === 1 && renderShippingStep()}
            {activeStep === 2 && renderPaymentStep()}
            {activeStep === 3 && renderReviewStep()}

            <div className="flex justify-between mt-8">
              <button
                onClick={() => {
                  setActiveStep(Math.max(1, activeStep - 1));
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                disabled={activeStep === 1 || isProcessing}
                className={`px-6 py-3 rounded-lg font-medium transition-all ${
                  activeStep === 1 || isProcessing
                    ? 'bg-gray-200 dark:bg-gray-700 text-gray-400 cursor-not-allowed' 
                    : 'bg-gray-600 text-white hover:bg-gray-700'
                }`}
              >
                Previous
              </button>
              
              {activeStep < 3 && (
                <button
                  onClick={handleContinue}
                  disabled={isProcessing}
                  className="px-8 py-3 bg-gradient-to-r from-blue-600 to-[#92400e] text-white rounded-lg font-medium hover:from-blue-700 hover:to-[#7c2d12] transition-all transform hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Continue
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-1">
            <div className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 rounded-2xl shadow-xl p-6 border border-white/20 sticky top-4">
              <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-6">Order Summary</h3>
              
              <div className="space-y-4 mb-6">
                {cartItems.map((item, index) => (
                  <div key={`cart-item-${item.id}-${index}`} className="flex justify-between items-start">
                    <div className="flex-1 mr-4">
                      <p className="font-medium text-gray-900 dark:text-white">{item.name}</p>
                      <p className="text-sm text-gray-500 dark:text-gray-400">Qty: {item.quantity}</p>
                    </div>
                    <p className="font-medium text-gray-900 dark:text-white">{formatCedi((item.price * item.quantity))}</p>
                  </div>
                ))}
              </div>

              <div className="border-t pt-4 space-y-3">
                <div className="flex justify-between text-gray-600 dark:text-gray-300">
                  <span>Subtotal</span>
                  <span>{formatCedi(subtotal)}</span>
                </div>
                <div className="flex justify-between text-gray-600 dark:text-gray-300">
                  <span>Shipping</span>
                  <span>{shownShipping === null ? 'Calculating…' : formatCedi(shownShipping)}</span>
                </div>
                <div className="flex justify-between text-gray-600 dark:text-gray-300">
                  <span>Tax</span>
                  <span>{Number.isFinite(tax) ? formatCedi(tax) : 'Calculating…'}</span>
                </div>

                {/* Coupon Code Input */}
                <div className="pt-2">
                  {appliedCoupon ? (
                    <div className="flex items-center justify-between bg-green-50 dark:bg-green-900/20 rounded-lg p-2">
                      <span className="text-sm text-green-700 dark:text-green-400 font-medium">
                        {appliedCoupon.code.toUpperCase()}
                      </span>
                      <button
                        onClick={() => { setAppliedCoupon(null); setCouponCode(''); }}
                        className="text-xs text-red-500 hover:text-red-700"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={couponCode}
                        onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                        placeholder="Coupon code"
                        className="flex-1 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                      />
                      <button
                        onClick={handleApplyCoupon}
                        disabled={couponLoading}
                        className="px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                      >
                        {couponLoading ? '...' : 'Apply'}
                      </button>
                    </div>
                  )}
                </div>

                {discount > 0 && (
                  <div className="flex justify-between text-green-600">
                    <span>Discount</span>
                    <span>-{formatCedi(discount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-xl font-bold text-gray-900 dark:text-white pt-3 border-t">
                  <span>Total</span>
                  <span>{shownTotal === null ? 'Calculating…' : formatCedi(shownTotal)}</span>
                </div>
                {isInternational && (
                  // Required attribution for the automatic exchange rates
                  // (backend/Services/exchangeRateService.js).
                  <p className="text-right text-xs text-gray-500 dark:text-gray-400">
                    <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="underline">Rates By Exchange Rate API</a>
                  </p>
                )}
              </div>

              <div className="mt-6 pt-6 border-t">
                <div className="flex items-center justify-center space-x-4 text-xs text-gray-500 dark:text-gray-400">
                  <div className="flex items-center">
                    <FaShieldAlt className="w-4 h-4 mr-1 text-green-500" />
                    Secure
                  </div>
                  <div className="flex items-center">
                    <FaLock className="w-4 h-4 mr-1 text-blue-500" />
                    Encrypted
                  </div>
                  <div className="flex items-center">
                    <FaCheck className="w-4 h-4 mr-1 text-[#b45309]" />
                    Verified
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-6 border-t">
                <p className="text-sm text-gray-600 dark:text-gray-300 mb-3 text-center">Powered by</p>
                <div className="flex items-center justify-center">
                  <div className="px-6 py-3 bg-gradient-to-r from-blue-600 to-cyan-500 rounded-lg">
                    <span className="text-white text-lg font-bold">PAYSTACK</span>
                  </div>
                </div>
              </div>

              <div className="mt-6 p-4 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
                <div className="flex items-start space-x-3">
                  <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center flex-shrink-0">
                    <FaUser className="w-4 h-4 text-blue-600" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">Need help?</p>
                      <p className="text-xs text-gray-600 dark:text-gray-300">Our customer support team is available 24/7</p>
                    <p className="text-xs text-blue-600 font-medium mt-1">+233 257144697</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}