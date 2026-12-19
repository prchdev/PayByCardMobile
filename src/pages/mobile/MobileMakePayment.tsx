import { useEffect, useState, useCallback, useRef } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Modal, Alert, StyleSheet, AppState, AppStateStatus, BackHandler } from 'react-native';
import { WebView } from 'react-native-webview';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CreditCard, CircleAlert as AlertCircle, ChevronDown, ChevronUp, Info, ArrowUpRight,
  Landmark, FileText, Wallet, Calculator, CheckCircle, Search, Clock, Circle as XCircle,
  X, Upload, Ticket, Tag,
} from 'lucide-react-native';
import MobileLayout from '../../components/mobile/MobileLayout';
import { useAuth } from '../../contexts/AuthContext';
import { useNav } from '../../hooks/useNav';
import { impact, selection } from '../../utils/haptics';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../utils/config';
import { getErrorMessage } from '../../utils/errorMessage';
import { getDeviceId } from '../../utils/deviceId';
import { buildAuthHeaders, checkSessionExpired } from '../../utils/api';
import { getSessionItem, setItem, removeItem } from '../../utils/secureStorage';
import { isCreditCardIfsc, looksLikeCreditCardNumber, isSelfAccountName } from '../../utils/beneficiaryValidation';
import { computeExpectedSettlementTimestamp, fmtSettlementDateTime } from '../../utils/settlementDate';

interface Beneficiary {
  id: string;
  full_name: string;
  bank_name: string;
  bank_account: string;
  ifsc: string;
  branch_name: string;
  account_type: string;
  email: string;
  mobile: string;
  pan_number?: string;
  status: string;
  is_verified_merchant?: boolean;
}

interface PaymentCategory {
  id: string;
  category_name: string;
  is_enabled: boolean;
  display_order: number;
  receiver_kyc_required: boolean;
  new_card_payment_delay_hours?: number;
  refund_after_hours?: number;
  settlement_time?: string;
  invoice_required: boolean;
  invoice_frequency_months: number;
  invoice_min_amount: number;
  max_payment_per_beneficiary: number;
}

interface PaymentOption {
  id: string;
  gateway_id: string;
  category_id: string;
  category_name: string;
  card_type: string;
  charges_percentage: number;
  discounted_charges_percentage: number;
  show_discount: boolean;
  gst_percentage: number;
  gateway_name: string;
  gateway_registered_name: string;
  gateway_gst_number: string;
  gateway_gst_percentage: number;
  payout_mode: string;
  settlement_time: string;
  is_instant_settlement: boolean;
  terms_and_conditions: string;
  business_surcharge_percentage: number;
  receiver_kyc_required: boolean;
}

interface PaymentGateway {
  id: string;
  gateway_name: string;
  status: string;
  payout_mode: string;
  registered_name: string;
  gst_number: string;
}

interface CouponResult {
  valid: boolean;
  couponId?: string;
  couponCode?: string;
  discountType?: string;
  discountValue?: number;
  maximumDiscountValue?: number | null;
  discountAmount?: number;
  newTotal?: number;
  error?: string;
}

interface ChargeBreakdown {
  amount: number;
  charges: string;
  gst: string;
  discount: string;
  discountApplied: boolean;
  totalAmount: string;
  effectiveChargesPercentage: number;
  baseChargesPercentage: number;
  surchargePercentage: number;
  category: { id: string; name: string; gstPercentage: number; receiverKycRequired: boolean };
  gateway: { id: string; name: string; registeredName: string; gstNumber: string; payoutMode: string };
}

function fmtAmt(v: string | number) {
  return parseFloat(String(v || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function MobileMakePayment() {
  const { navigate, reset, route } = useNav();
  const { userId, userEmail } = (route.params || {}) as { userId?: string; userEmail?: string };
  const { logout } = useAuth();
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [categories, setCategories] = useState<PaymentCategory[]>([]);
  const [paymentOptions, setPaymentOptions] = useState<PaymentOption[]>([]);
  const [gateways, setGateways] = useState<PaymentGateway[]>([]);
  const [selectedBeneficiary, setSelectedBeneficiary] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedOption, setSelectedOption] = useState('');
  const [amount, setAmount] = useState('');
  const [loading, setLoading] = useState(true);
  const [kycStatus, setKycStatus] = useState<{ isVerified: boolean; status: string; isRestricted?: boolean; businessCategorySurgeCharge?: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showBeneficiaryList, setShowBeneficiaryList] = useState(false);
  const [showCategoryList, setShowCategoryList] = useState(false);
  const [showOptionList, setShowOptionList] = useState(false);
  const [paymentLimits, setPaymentLimits] = useState<{ minimum_amount: number; maximum_amount: number } | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [chargeBreakdown, setChargeBreakdown] = useState<ChargeBreakdown | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [paymentResult, setPaymentResult] = useState<{ success: boolean; reference: string; totalAmount: string; message: string } | null>(null);
  const [expectedSettlementAt, setExpectedSettlementAt] = useState<string | null>(null);
  const [gatewayLoading, setGatewayLoading] = useState(false);
  const [billFile, setBillFile] = useState<{ uri: string; name: string; size: number; mimeType: string } | null>(null);
  const [billFileUrl, setBillFileUrl] = useState<string>('');
  const [uploadingBill, setUploadingBill] = useState(false);
  const [billRequired, setBillRequired] = useState(false);
  const [checkingBillRequired, setCheckingBillRequired] = useState(false);
  const [monthlyLimitExceeded, setMonthlyLimitExceeded] = useState(false);
  const [monthlyLimitInfo, setMonthlyLimitInfo] = useState<{ max: number; total: number } | null>(null);
  const [checkingMonthlyLimit, setCheckingMonthlyLimit] = useState(false);
  const [invoiceCheck, setInvoiceCheck] = useState<{
    invoiceRequired: boolean;
    hasConfirmedInvoice: boolean;
    canUsePreviousInvoice: boolean;
    needsInvoiceUpload: boolean;
    lastConfirmedAt?: string;
  } | null>(null);
  const [checkingInvoice, setCheckingInvoice] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponResult | null>(null);
  const [couponMessage, setCouponMessage] = useState('');
  const [couponMessageType, setCouponMessageType] = useState<'success' | 'error' | ''>('');
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const webViewRef = useRef<any>(null);
  const insets = useSafeAreaInsets();
  const [checkoutHtml, setCheckoutHtml] = useState<string | null>(null);
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutPaymentInfo, setCheckoutPaymentInfo] = useState<any>(null);
  const pendingPaymentRef = useRef<any>(null);
  const pollOnForegroundRef = useRef(false);
  const [allowCreditCard, setAllowCreditCard] = useState(true);
  const [allowSelfTransfer, setAllowSelfTransfer] = useState(true);
  const [userProfile, setUserProfile] = useState<{ full_name: string; email: string; mobile: string; pan_number: string } | null>(null);
  const [userBankAccounts, setUserBankAccounts] = useState<{ bank_account_number: string; ifsc_code: string }[]>([]);
  const [bankingHolidays, setBankingHolidays] = useState<string[]>([]);

  // Upcoming banking holidays for the Expected Settlement Date preview. The
  // authoritative value is computed server-side when the payment is initiated.
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/get-banking-holidays`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: JSON.stringify({ userId }),
        });
        const result = await res.json();
        if (res.ok && Array.isArray(result.holidays)) {
          setBankingHolidays(result.holidays.map((h: any) => h.date));
        }
      } catch {
        // Preview-only; a failure simply hides the preview row.
      }
    })();
  }, [userId]);

  const pickBillFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/png', 'image/jpeg', 'application/pdf'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.length) return;
      const file = result.assets[0];
      if (file.size && file.size > 1024 * 1024) {
        Alert.alert('File Too Large', 'File size must be less than 1 MB');
        return;
      }
      setBillFile({ uri: file.uri, name: file.name, size: file.size || 0, mimeType: file.mimeType || '' });
      setBillFileUrl('');
    } catch (err) {
      Alert.alert('Error', getErrorMessage(err, 'Failed to pick file'));
    }
  };

  const uploadBillFile = async (): Promise<string | null> => {
    if (!billFile || !userId) return null;
    if (billFileUrl) return billFileUrl;
    setUploadingBill(true);
    try {
      const mimeType = billFile.mimeType || (billFile.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
      const uploadResult = await new Promise<string | null>(async (resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${SUPABASE_URL}/functions/v1/upload-bill-file`);
        xhr.setRequestHeader('Authorization', `Bearer ${SUPABASE_ANON_KEY}`);
        const sessionToken = await getSessionItem('pbc_session');
        if (sessionToken) xhr.setRequestHeader('x-pbc-session', sessionToken);
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300 && data.url) {
              resolve(data.url);
            } else {
              reject(new Error(data.error || 'Upload failed'));
            }
          } catch {
            reject(new Error('Upload failed'));
          }
        };
        xhr.onerror = () => reject(new Error('Network error during upload'));
        const formData = new FormData();
        formData.append('file', { uri: billFile.uri, name: billFile.name, type: mimeType } as any);
        formData.append('userId', userId);
        xhr.send(formData);
      });
      if (uploadResult) setBillFileUrl(uploadResult);
      return uploadResult;
    } catch (err) {
      Alert.alert('Upload Failed', getErrorMessage(err, 'Failed to upload bill file'));
      return null;
    } finally { setUploadingBill(false); }
  };

  useEffect(() => {
    if (!userId) { navigate('/mobile/login'); return; }
    fetchCompanySettings();
    fetchUserProfile();
    Promise.all([fetchBeneficiaries(), fetchCategories(), fetchPaymentOptions(), fetchGateways(), fetchPaymentLimits(), fetchKycStatus()]).finally(() => setLoading(false));

    // Check for a pending payment from a previous checkout that was interrupted
    // (e.g. Android killed the app while the bank OTP page was open).
    (async () => {
      try {
        const stored = await getSessionItem('pbc_pending_payment');
        if (!stored) return;
        const pending = JSON.parse(stored);
        if (!pending?.id) return;
        // Ignore markers left by very old interrupted payments — they are already
        // reflected in transaction history and must not hijack a fresh payment session.
        if (pending.savedAt && Date.now() - pending.savedAt > 24 * 60 * 60 * 1000) {
          await removeItem('pbc_pending_payment');
          return;
        }
        // Clear it immediately so we don't re-trigger on every mount
        await removeItem('pbc_pending_payment');
        // Poll the payment status — the gateway webhook may have already updated it
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            const res = await fetch(`${SUPABASE_URL}/functions/v1/check-payment-status`, {
              method: 'POST',
              headers: await buildAuthHeaders(),
              body: JSON.stringify({ paymentId: pending.id, userId }),
            });
            await checkSessionExpired(res);
            const data = await res.json();
            if (res.ok && data.success) {
              const status = data.payment?.status;
              if (status === 'completed' || status === 'settlement_pending' || status === 'kyc_pending') {
                setPaymentResult({
                  success: true,
                  reference: pending.reference || '',
                  totalAmount: pending.totalAmount || '',
                  message: data.payment?.status === 'kyc_pending'
                    ? 'Your payment was received successfully. Payout to the beneficiary will be processed after Merchant KYC / Onboarding is completed by the receiver.'
                    : 'Your payment has been processed successfully!',
                });
                return;
              }
              if (status === 'failed' || status === 'cancelled') {
                // The interrupted payment already ended in failure/cancellation —
                // it is visible in transaction history, so don't replace the
                // payment form with a failure screen on load.
                return;
              }
            }
          } catch {}
          if (attempt < 4) await new Promise(r => setTimeout(r, 2000));
        }
        // Still pending after polling — show processing message
        setPaymentResult({
          success: false,
          reference: pending.reference || '',
          totalAmount: pending.totalAmount || '',
          message: 'Payment is still being processed. Please check your transaction history for the final status.',
        });
      } catch {}
    })();
  }, [userId]);

  const fetchCompanySettings = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-company-settings`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.settings) {
        setAllowCreditCard(!!data.settings.allow_credit_card_payment);
        setAllowSelfTransfer(!!data.settings.allow_self_transfer);
      }
    } catch {}
  };

  const fetchUserProfile = async () => {
    try {
      const [profileRes, bankRes] = await Promise.all([
        fetch(`${SUPABASE_URL}/functions/v1/get-user-profile-for-bank`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: JSON.stringify({ userId }),
        }),
        fetch(`${SUPABASE_URL}/functions/v1/get-user-bank-accounts`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: JSON.stringify({ userId }),
        }),
      ]);
      const profileData = await profileRes.json();
      if (profileRes.ok) setUserProfile(profileData);
      const bankData = await bankRes.json();
      if (bankRes.ok && bankData.accounts) setUserBankAccounts(bankData.accounts);
    } catch {}
  };

  const fetchKycStatus = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/check-kyc-status`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ userId }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setKycStatus({ isVerified: data.isVerified === true || data.status === 'verified', status: data.status, isRestricted: data.isRestricted, businessCategorySurgeCharge: data.businessCategorySurgeCharge || 0 });
    } catch {}
  };

  const fetchBeneficiaries = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-active-beneficiaries`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ userId }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setBeneficiaries((data.beneficiaries || []).filter((b: Beneficiary) => b.status === 'Active'));
    } catch {}
  };

  const fetchCategories = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-payment-categories-list`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ userId }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setCategories(data.categories || []);
    } catch {}
  };

  const fetchPaymentOptions = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-gateway-charges`, {
        method: 'GET',
        headers: await buildAuthHeaders(),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setPaymentOptions(data.paymentOptions || []);
    } catch {}
  };

  const fetchGateways = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-payment-gateways`, {
        method: 'GET',
        headers: await buildAuthHeaders(),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setGateways(data.gateways || []);
    } catch {}
  };

  const fetchPaymentLimits = async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-payment-limits`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ userId }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setPaymentLimits({ minimum_amount: data.minimum_amount, maximum_amount: data.maximum_amount });
    } catch {}
  };

  const selectedOpt = paymentOptions.find(o => o.id === selectedOption);
  const isCreditCardBeneficiary = (b: Beneficiary): boolean =>
    isCreditCardIfsc(b.ifsc) || looksLikeCreditCardNumber(b.bank_account);

  const isSelfTransferBeneficiary = (b: Beneficiary): boolean => {
    if (!userProfile) return false;
    const normalize = (s: string) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (isSelfAccountName(b.full_name, userProfile.full_name)) return true;
    if (normalize(b.email) && normalize(b.email) === normalize(userProfile.email)) return true;
    const bMobile = (b.mobile || '').replace(/\D/g, '').slice(-10);
    const uMobile = (userProfile.mobile || '').replace(/\D/g, '').slice(-10);
    if (bMobile && uMobile && bMobile === uMobile) return true;
    if (b.pan_number && userProfile.pan_number &&
        b.pan_number.trim().toUpperCase() === userProfile.pan_number.trim().toUpperCase()) return true;
    const bAcc = (b.bank_account || '').replace(/\s+/g, '');
    const bIfsc = (b.ifsc || '').trim().toUpperCase();
    if (bAcc && bIfsc && userBankAccounts.some(a =>
      (a.bank_account_number || '').replace(/\s+/g, '') === bAcc &&
      (a.ifsc_code || '').trim().toUpperCase() === bIfsc)) return true;
    return false;
  };

  const visibleBeneficiaries = beneficiaries.filter((b) => {
    if (!allowCreditCard && isCreditCardBeneficiary(b)) return false;
    if (!allowSelfTransfer && isSelfTransferBeneficiary(b)) return false;
    return true;
  });
  const selectedBen = beneficiaries.find(b => b.id === selectedBeneficiary);
  const isBusiness = selectedBen?.account_type === 'Current';
  const selectedGateway = selectedOpt ? gateways.find(g => g.id === selectedOpt.gateway_id) : undefined;

  const calculateCharges = useCallback(async () => {
    const amt = parseFloat(amount);
    if (!amt || isNaN(amt) || !selectedOption || !selectedOpt?.gateway_id) {
      setChargeBreakdown(null);
      return;
    }
    setCalculating(true);
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/calculate-payment-option-charges`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({
          amount: amt,
          categoryId: selectedOption,
          gatewayId: selectedOpt.gateway_id,
          isBusiness,
          userId,
          businessCategorySurgeCharge: kycStatus?.businessCategorySurgeCharge || 0,
        }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setChargeBreakdown(data);
      else setChargeBreakdown(null);
    } catch { setChargeBreakdown(null); }
    finally { setCalculating(false); }
  }, [amount, selectedOption, selectedOpt, isBusiness, userId, kycStatus]);

  useEffect(() => {
    const timeout = setTimeout(() => { if (amount && selectedOption && selectedOpt?.gateway_id) calculateCharges(); }, 500);
    return () => clearTimeout(timeout);
  }, [amount, selectedOption, selectedOpt, calculateCharges, userId]);

  // Clear coupon when amount or payment option changes
  useEffect(() => {
    if (appliedCoupon) {
      setAppliedCoupon(null);
      setCouponMessage('');
      setCouponMessageType('');
    }
  }, [amount, selectedOption]);

  // Poll payment status when app returns to foreground while checkout is open.
  // The bank OTP page may open in an external app, sending our app to background.
  // When the user returns, the Razorpay callback may have been lost.
  useEffect(() => {
    const handler = (nextState: AppStateStatus) => {
      if (nextState !== 'active') return;
      if (!showCheckout || !pendingPaymentRef.current) return;
      if (pollOnForegroundRef.current) return;
      pollOnForegroundRef.current = true;
      const payment = pendingPaymentRef.current;
      (async () => {
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            const res = await fetch(`${SUPABASE_URL}/functions/v1/check-payment-status`, {
              method: 'POST',
              headers: await buildAuthHeaders(),
              body: JSON.stringify({ paymentId: payment.id, userId }),
            });
            await checkSessionExpired(res);
            const data = await res.json();
            if (res.ok && data.success) {
              const status = data.payment?.status;
              if (status === 'completed' || status === 'settlement_pending' || status === 'kyc_pending') {
                closeCheckout();
                handlePaymentSuccess(data.payment, payment);
                return;
              }
              if (status === 'failed' || status === 'cancelled') {
                closeCheckout();
                handlePaymentFailed(payment, data.payment?.failure_reason);
                return;
              }
            }
          } catch {}
          if (attempt < 4) await new Promise(r => setTimeout(r, 2000));
        }
        pollOnForegroundRef.current = false;
      })();
    };
    const sub = AppState.addEventListener('change', handler);
    return () => sub.remove();
  }, [showCheckout, userId]);

  // Disable Android hardware back while the payment gateway checkout is open —
  // pressing back dismisses the gateway mid-payment and marks the transaction failed.
  useEffect(() => {
    if (!showCheckout) return;
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => backHandler.remove();
  }, [showCheckout]);

  const handleLogout = () => { logout(); reset('/mobile/login'); };

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code) {
      setCouponMessage('Please enter a coupon code.');
      setCouponMessageType('error');
      return;
    }
    if (!selectedOption) {
      setCouponMessage('Please select a payment option before applying coupon.');
      setCouponMessageType('error');
      return;
    }
    setApplyingCoupon(true);
    setCouponMessage('');
    setCouponMessageType('');
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/validate-coupon`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({
          userId,
          couponCode: code,
          totalAmount: parseFloat(chargeBreakdown?.totalAmount || amount || '0'),
        }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (data.valid) {
        setAppliedCoupon(data);
        setCouponMessage(`Coupon applied! You save \u20B9${data.discountAmount.toFixed(2)}`);
        setCouponMessageType('success');
      } else {
        setAppliedCoupon(null);
        setCouponMessage(data.error || 'Invalid coupon');
        setCouponMessageType('error');
      }
    } catch {
      setAppliedCoupon(null);
      setCouponMessage('Failed to validate coupon. Please try again.');
      setCouponMessageType('error');
    } finally { setApplyingCoupon(false); }
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponMessage('');
    setCouponMessageType('');
  };

  const couponDiscountAmount = appliedCoupon ? (appliedCoupon.discountAmount || 0) : 0;
  const finalTotalAfterCoupon = appliedCoupon ? (appliedCoupon.newTotal || 0) : (chargeBreakdown ? parseFloat(chargeBreakdown.totalAmount) : 0);

  const selectedCat = categories.find(c => c.id === selectedCategory);

  // Check bill required whenever category, beneficiary, or amount changes
  useEffect(() => {
    const checkRequirement = async () => {
      if (!selectedCategory || !selectedBeneficiary || !amount) {
        setBillRequired(false);
        return;
      }
      const amountValue = parseFloat(amount);
      if (isNaN(amountValue) || amountValue <= 0) {
        setBillRequired(false);
        return;
      }
      setCheckingBillRequired(true);
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/check-invoice-verification`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: JSON.stringify({ userId, beneficiaryId: selectedBeneficiary, categoryId: selectedCategory, amount: amountValue }),
        });
        await checkSessionExpired(res);
        const data = await res.json();
        if (res.ok) {
          setInvoiceCheck(data);
          setBillRequired(data.needsInvoiceUpload);
        }
      } catch {} finally { setCheckingBillRequired(false); }
    };
    checkRequirement();
  }, [selectedCategory, selectedBeneficiary, amount, userId]);

  // Check monthly beneficiary limit whenever category or beneficiary changes
  useEffect(() => {
    const checkLimit = async () => {
      if (!selectedCategory || !selectedBeneficiary) {
        setMonthlyLimitExceeded(false);
        setMonthlyLimitInfo(null);
        return;
      }
      const cat = categories.find(c => c.id === selectedCategory);
      if (!cat || !cat.max_payment_per_beneficiary || cat.max_payment_per_beneficiary <= 0) {
        setMonthlyLimitExceeded(false);
        setMonthlyLimitInfo(null);
        return;
      }
      setCheckingMonthlyLimit(true);
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/check-beneficiary-monthly-limit`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: JSON.stringify({ userId, beneficiaryId: selectedBeneficiary, categoryId: selectedCategory }),
        });
        await checkSessionExpired(res);
        const data = await res.json();
        if (res.ok) {
          setMonthlyLimitExceeded(data.limitExceeded);
          setMonthlyLimitInfo({ max: data.maxPerBeneficiary, total: data.totalThisMonth });
        }
      } catch {} finally { setCheckingMonthlyLimit(false); }
    };
    checkLimit();
  }, [selectedCategory, selectedBeneficiary, userId]);

  const validate = (): string | null => {
    if (!selectedBeneficiary) return 'Please select a beneficiary';
    if (!selectedCategory) return 'Please select a payment category';
    if (!selectedOption) return 'Please select a payment option';
    if (!selectedOpt?.gateway_id) return 'This payment option does not have a gateway configured';
    const amt = parseFloat(amount);
    if (!amt || isNaN(amt)) return 'Enter a valid amount';
    if (paymentLimits) {
      if (amt < paymentLimits.minimum_amount) return `Minimum amount is \u20B9${fmtAmt(paymentLimits.minimum_amount)}`;
      if (amt > paymentLimits.maximum_amount) return `Maximum amount is \u20B9${fmtAmt(paymentLimits.maximum_amount)}`;
    } else if (amt < 1) {
      return 'Enter a valid amount (minimum \u20B91)';
    }
    if (billRequired && !billFile) return 'Please upload an agreement/invoice/bill for this payment';
    if (monthlyLimitExceeded) {
      const max = monthlyLimitInfo?.max || 0;
      return `The maximum permitted payment of \u20B9${fmtAmt(max)} per beneficiary per month for "${selectedCat?.category_name || 'this category'}" has already been reached for ${selectedBen?.full_name || 'this beneficiary'} this month.`;
    }
    return null;
  };

  const handleConfirm = async () => {
    setError('');
    const validationError = validate();
    if (validationError) { setError(validationError); return; }
    if (!chargeBreakdown) {
      await calculateCharges();
    }
    setShowConfirm(true);
  };

  // ── Payment Gateway Checkout ─────────────────────────────────────────────────
  // Build a self-contained HTML page that loads the gateway SDK and opens checkout
  // inside an in-app WebView. This works on both native and web — no external
  // browser activity required.
  const openGatewayCheckout = async (gatewayConfig: any, paymentInfo: any) => {
    setGatewayLoading(false);
    setCheckoutPaymentInfo(paymentInfo);
    pendingPaymentRef.current = paymentInfo;
    if (paymentInfo?.id) {
      setItem('pbc_pending_payment', JSON.stringify({ id: paymentInfo.id, reference: paymentInfo.reference || paymentInfo.payment_reference || '', totalAmount: String(paymentInfo.totalAmount || paymentInfo.total_amount || chargeBreakdown?.totalAmount || amount), savedAt: Date.now() })).catch(() => {});
    }

    const html = buildCheckoutHtml(gatewayConfig, paymentInfo);
    if (html) {
      setCheckoutHtml(html);
      setShowCheckout(true);
    } else {
      removeItem('pbc_pending_payment').catch(() => {});
      setPaymentResult({
        success: false,
        reference: paymentInfo.reference || '',
        totalAmount: String(paymentInfo.totalAmount || chargeBreakdown?.totalAmount || amount),
        message: 'Unable to open payment gateway. Please try again or contact support.',
      });
    }
  };

  const closeCheckout = () => {
    setShowCheckout(false);
    setCheckoutHtml(null);
    setCheckoutPaymentInfo(null);
    pendingPaymentRef.current = null;
    removeItem('pbc_pending_payment').catch(() => {});
  };

  const onCheckoutMessage = (event: any) => {
    const data = event.nativeEvent.data;
    if (!data) return;
    try {
      const msg = JSON.parse(data);
      if (msg.type === 'PAYMENT_SUCCESS') {
        closeCheckout();
        if (checkoutPaymentInfo) handlePaymentSuccess(msg.data || {}, checkoutPaymentInfo);
      } else if (msg.type === 'PAYMENT_FAILED') {
        closeCheckout();
        if (checkoutPaymentInfo) handlePaymentFailed(checkoutPaymentInfo, msg.message);
      } else if (msg.type === 'PAYMENT_DISMISSED') {
        closeCheckout();
        if (checkoutPaymentInfo) handlePaymentDismiss(checkoutPaymentInfo);
      }
    } catch {}
  };

  const onCheckoutNavigationStateChange = (navState: any) => {
    const title = navState.title || '';
    if (title === 'PAYMENT_SUCCESS') {
      closeCheckout();
      if (checkoutPaymentInfo) handlePaymentSuccess({}, checkoutPaymentInfo);
    } else if (title === 'PAYMENT_FAILED') {
      closeCheckout();
      if (checkoutPaymentInfo) handlePaymentFailed(checkoutPaymentInfo);
    } else if (title === 'PAYMENT_DISMISSED') {
      closeCheckout();
      if (checkoutPaymentInfo) handlePaymentDismiss(checkoutPaymentInfo);
    }
  };

  const buildCheckoutHtml = (gatewayConfig: any, paymentInfo: any): string | null => {
    const gatewayName = (gatewayConfig.gateway || '').toLowerCase();
    const options = gatewayConfig.options || {};

    // PhonePe provides a direct checkout URL — redirect to it
    if (options.checkoutUrl) {
      const allowedDomains = ['api.phonepe.com', 'api-preprod.phonepe.com'];
      try {
        const parsed = new URL(options.checkoutUrl);
        if (!allowedDomains.includes(parsed.hostname)) {
          return null;
        }
      } catch {
        return null;
      }
      return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:0}.spinner-wrap{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:16px;font-family:-apple-system,system-ui,sans-serif}.spinner{width:40px;height:40px;border:4px solid #e5e7eb;border-top-color:#8c76f0;border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}</style></head><body><div class="spinner-wrap"><div class="spinner"></div><div style="color:#6b7280;font-size:14px">Redirecting to payment gateway...</div></div><script>window.location.href=${JSON.stringify(options.checkoutUrl)};</script></body></html>`;
    }

    const loadingHtml = `<style>body{margin:0;padding:0;background:#f9fafb;font-family:-apple-system,system-ui,sans-serif}.loading{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:16px}.spinner{width:40px;height:40px;border:4px solid #e5e7eb;border-top-color:#8c76f0;border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}.text{color:#6b7280;font-size:14px}</style>`;

    if (gatewayName === 'razorpay') {
      const sdkUrl = gatewayConfig.sdkUrl || 'https://checkout.razorpay.com/v1/checkout.js';
      // Spread all options from the backend config, then add handler and modal for WebView communication
      const backendOptions = options;
      const checkoutOptions: any = {
        key: backendOptions.key || gatewayConfig.keyId,
        amount: backendOptions.amount,
        currency: backendOptions.currency || 'INR',
        name: backendOptions.name || 'PayByCard',
        description: backendOptions.description || `Payment: ${paymentInfo.reference || ''}`,
        order_id: backendOptions.order_id,
        prefill: backendOptions.prefill || {},
        theme: backendOptions.theme || { color: '#2563eb' },
      };
      // Pass through method and allowed card types from backend for card filtering
      if (backendOptions.method) {
        checkoutOptions.method = backendOptions.method;
      }
      if (gatewayConfig.allowedCardTypes && gatewayConfig.allowedCardTypes.length > 0) {
        checkoutOptions._allowedCardTypes = gatewayConfig.allowedCardTypes;
      }
      if (backendOptions.config) {
        checkoutOptions.config = backendOptions.config;
      }

      return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">${loadingHtml}</head><body>
  <div class="loading"><div class="spinner"></div><div class="text">Opening payment gateway...</div></div>
  <script src="${sdkUrl}"></script>
  <script>
    (function(){
      function openCheckout(){
        var opt=${JSON.stringify(checkoutOptions)};
        opt.handler=function(r){window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_SUCCESS',data:r}));document.title='PAYMENT_SUCCESS';document.body.innerHTML='<div class="loading"><div class="text">Payment successful!</div></div>';};
        opt.modal={ondismiss:function(){window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_DISMISSED'}));document.title='PAYMENT_DISMISSED';document.body.innerHTML='<div class="loading"><div class="text">Payment cancelled.</div></div>';}};
        var rzp=new Razorpay(opt);
        rzp.on('payment.failed',function(r){window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_FAILED',message:r.error.description}));document.title='PAYMENT_FAILED';document.body.innerHTML='<div class="loading"><div class="text">Payment failed.</div></div>';});
        rzp.open();
      }
      if(typeof Razorpay!=='undefined'){openCheckout();}else{var ci=setInterval(function(){if(typeof Razorpay!=='undefined'){clearInterval(ci);openCheckout();}},100);setTimeout(function(){clearInterval(ci);},15000);}
    })();
  </script></body></html>`;
    }

    if (gatewayName === 'cashfree') {
      const sdkUrl = gatewayConfig.sdkUrl || 'https://sdk.cashfree.com/js/v3/cashfree.js';
      const paymentSessionId = options.paymentSessionId;
      const orderAmount = options.orderAmount;
      const orderCurrency = options.orderCurrency || 'INR';
      const returnUrl = options.returnUrl || gatewayConfig.callbackUrl;
      const environment = gatewayConfig.environment || 'production';

      return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">${loadingHtml}</head><body>
  <div class="loading"><div class="spinner"></div><div class="text">Opening Cashfree payment...</div></div>
  <script src="${sdkUrl}"></script>
  <script>
    (function(){
      function openCheckout(){
        Cashfree({env:'${environment}'}).checkout({paymentSessionId:${JSON.stringify(paymentSessionId)},orderAmount:${JSON.stringify(orderAmount)},orderCurrency:${JSON.stringify(orderCurrency)},returnUrl:${JSON.stringify(returnUrl)},
        onSuccess:function(r){window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_SUCCESS',data:r}));document.title='PAYMENT_SUCCESS';},
        onFailure:function(r){window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_FAILED',message:r.error?.message||'Payment failed'}));document.title='PAYMENT_FAILED';}});
      }
      if(typeof Cashfree!=='undefined'){openCheckout();}else{var ci=setInterval(function(){if(typeof Cashfree!=='undefined'){clearInterval(ci);openCheckout();}},100);setTimeout(function(){clearInterval(ci);},15000);}
    })();
  </script></body></html>`;
    }

    if (gatewayName === 'payu') {
      const sdkUrl = gatewayConfig.sdkUrl || 'https://jssdk.payu.in/bolt/bolt.min.js';
      const opt = options;
      return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">${loadingHtml}</head><body>
  <div class="loading"><div class="spinner"></div><div class="text">Opening PayU payment...</div></div>
  <script src="${sdkUrl}"></script>
  <script>
    (function(){
      function openCheckout(){
        bolt.launchPayment({key:${JSON.stringify(opt.key)},txnid:${JSON.stringify(opt.txnid)},amount:${JSON.stringify(opt.amount)},productinfo:${JSON.stringify(opt.productinfo)},firstname:${JSON.stringify(opt.firstname)},email:${JSON.stringify(opt.email)},phone:${JSON.stringify(opt.phone)},surl:${JSON.stringify(opt.surl)},furl:${JSON.stringify(opt.furl)},hash:${JSON.stringify(opt.hash)},enforce_paymethod:${JSON.stringify(opt.enforce_paymethod||'')}},
        function(r){if(r.status==='success'){window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_SUCCESS',data:r}));document.title='PAYMENT_SUCCESS';}else{window.ReactNativeWebView.postMessage(JSON.stringify({type:'PAYMENT_FAILED',message:r.message||'Payment failed'}));document.title='PAYMENT_FAILED';}});
      }
      if(typeof bolt!=='undefined'){openCheckout();}else{var ci=setInterval(function(){if(typeof bolt!=='undefined'){clearInterval(ci);openCheckout();}},100);setTimeout(function(){clearInterval(ci);},15000);}
    })();
  </script></body></html>`;
    }

    // For gateways that use a redirect URL (ccavenue, easebuzz, zaakpay, enkash, phonepe),
    // load the SDK URL and let it redirect. Fall back to the SDK URL directly.
    if (gatewayConfig.sdkUrl) {
      return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">${loadingHtml}</head><body>
  <div class="loading"><div class="spinner"></div><div class="text">Redirecting to payment gateway...</div></div>
  <script>window.location.href=${JSON.stringify(gatewayConfig.sdkUrl)};</script></body></html>`;
    }

    return null;
  };

  const checkPaymentStatus = async (paymentInfo: any) => {
    // Poll a few times in case the gateway webhook hasn't fired yet
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/check-payment-status`, {
          method: 'POST',
          headers: await buildAuthHeaders(),
          body: JSON.stringify({ paymentId: paymentInfo.id, userId }),
        });
        await checkSessionExpired(res);
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Status check failed');

        const paymentStatus = data.payment?.status || 'pending';

        if (paymentStatus === 'completed') {
          handlePaymentSuccess(data.payment, paymentInfo);
          return;
        }
        if (paymentStatus === 'failed') {
          handlePaymentFailed(paymentInfo, data.payment?.failure_reason || 'Payment failed. Please try again.');
          return;
        }
        // Still pending/processing - wait and retry
        if (attempt < 2) await new Promise(r => setTimeout(r, 2000));
      } catch {
        if (attempt < 2) await new Promise(r => setTimeout(r, 2000));
      }
    }

    // After 3 attempts, show as pending (not success)
    setPaymentResult({
      success: false,
      reference: paymentInfo.reference || '',
      totalAmount: String(paymentInfo.totalAmount || chargeBreakdown?.totalAmount || amount),
      message: 'Payment is still being processed. Please check your transaction history for the final status.',
    });
  };

  const handlePaymentSuccess = async (response: any, payment: any) => {
    const payId = payment?.id || '';
    const payRef = payment?.reference || payment?.payment_reference || '';
    const payAmt = String(payment?.totalAmount || payment?.total_amount || chargeBreakdown?.totalAmount || amount);

    // The server rejects 'success' status from non-internal callers (403).
    // Use check-payment-status which verifies with the gateway and internally
    // calls save-transaction-status with the service role key, so the payment
    // status is updated immediately instead of waiting for a cron job.
    let resolvedStatus: string | null = null;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/check-payment-status`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ paymentId: payId, userId }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok && data.success) {
        resolvedStatus = data.payment?.status || null;
      }
    } catch {}

    setPaymentResult({
      success: true,
      reference: payRef,
      totalAmount: payAmt,
      message: resolvedStatus === 'kyc_pending'
        ? 'Your payment was received successfully. Payout to the beneficiary will be processed after Merchant KYC / Onboarding is completed by the receiver.'
        : 'Your payment has been processed successfully!',
    });
  };

  const handlePaymentFailed = async (payment: any, failureReason?: string) => {
    const payId = payment?.id || '';
    const payRef = payment?.reference || payment?.payment_reference || '';
    const payAmt = String(payment?.totalAmount || payment?.total_amount || chargeBreakdown?.totalAmount || amount);
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/save-transaction-status`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({
          userId,
          paymentId: payId,
          transactionReference: payRef,
          status: 'failed',
          amount: payAmt,
          gatewayResponse: { failure_reason: failureReason || 'Payment failed at gateway' },
          gatewayName: selectedOpt?.gateway_name || null,
        }),
      });
      await checkSessionExpired(res);
    } catch {}
    setPaymentResult({
      success: false,
      reference: payRef,
      totalAmount: payAmt,
      message: failureReason || 'Payment failed. Please try again.',
    });
  };

  const handlePaymentDismiss = async (payment: any) => {
    const payId = payment?.id || '';
    const payRef = payment?.reference || payment?.payment_reference || '';
    const payAmt = String(payment?.totalAmount || payment?.total_amount || chargeBreakdown?.totalAmount || amount);

    // Like the website: when the gateway window is dismissed, poll check-payment-status
    // a few times before marking as cancelled — the user may have completed the payment
    // even though the webview was closed.
    if (payId) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(`${SUPABASE_URL}/functions/v1/check-payment-status`, {
            method: 'POST',
            headers: await buildAuthHeaders(),
            body: JSON.stringify({ paymentId: payId, userId }),
          });
          await checkSessionExpired(res);
          const data = await res.json();
          if (res.ok && data.success) {
            const status = data.payment?.status;
            if (status === 'completed' || status === 'settlement_pending' || status === 'kyc_pending') {
              handlePaymentSuccess(data.payment, payment);
              return;
            }
            if (status === 'failed' || status === 'cancelled') {
              handlePaymentFailed(payment, data.payment?.failure_reason || 'Payment failed.');
              return;
            }
          }
        } catch {}
        if (attempt < 2) await new Promise(r => setTimeout(r, 2000));
      }
    }

    // After polling, if still no definitive status, mark as cancelled
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/save-transaction-status`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({
          userId,
          paymentId: payId,
          transactionReference: payRef,
          status: 'cancelled',
          amount: payAmt,
          gatewayResponse: { reason: 'User dismissed payment gateway' },
          gatewayName: selectedOpt?.gateway_name || null,
        }),
      });
      await checkSessionExpired(res);
    } catch {}
    setPaymentResult({
      success: false,
      reference: payRef,
      totalAmount: payAmt,
      message: 'Payment was cancelled. You can retry the payment from your transaction history.',
    });
  };

  const handleSubmit = async () => {
    setShowConfirm(false);
    setSubmitting(true);
    setGatewayLoading(true);
    setError('');
    try {
      const amt = parseFloat(amount);
      let uploadedBillUrl: string | null = billFileUrl;
      if (billFile && !uploadedBillUrl) {
        uploadedBillUrl = await uploadBillFile();
        if (!uploadedBillUrl) {
          setSubmitting(false);
          setGatewayLoading(false);
          return;
        }
      }
      const deviceId = await getDeviceId();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/initiate-payment`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({
          userId,
          beneficiaryId: selectedBeneficiary,
          businessCategoryId: selectedCategory,
          paymentOptionId: selectedOption,
          gatewayId: selectedOpt?.gateway_id,
          cardType: selectedOpt?.card_type || selectedOpt?.category_name,
          amount: amt,
          charges: chargeBreakdown ? parseFloat(chargeBreakdown.charges) : 0,
          gst: chargeBreakdown ? parseFloat(chargeBreakdown.gst) : 0,
          discount: chargeBreakdown ? parseFloat(chargeBreakdown.discount) : 0,
          totalAmount: appliedCoupon ? finalTotalAfterCoupon : (chargeBreakdown ? parseFloat(chargeBreakdown.totalAmount) : amt),
          couponId: appliedCoupon?.couponId || null,
          couponCode: appliedCoupon?.couponCode || null,
          isBusiness,
          deviceId,
          billFileUrl: uploadedBillUrl || null,
          payoutMode: selectedOpt?.payout_mode || selectedGateway?.payout_mode || 'payment_split',
          receiverKycRequired: selectedCat?.receiver_kyc_required || false,
          refundAfterHours: selectedCat?.refund_after_hours || 0,
        }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to initiate payment');

      setExpectedSettlementAt(
        computeExpectedSettlementTimestamp(
          selectedOpt?.settlement_time || selectedCat?.settlement_time || '',
          bankingHolidays
        ) || data.payment?.expectedSettlementDate || null
      );

      // If gateway config is returned, open the gateway checkout before showing result
      if (data.gatewayConfig) {
        await openGatewayCheckout(data.gatewayConfig, data.payment);
      } else {
        // No gateway config - payment is pending/offline
        setPaymentResult({
          success: false,
          reference: data.payment?.reference || data.payment?.payment_reference || '',
          totalAmount: data.payment?.totalAmount ? String(data.payment.totalAmount) : (chargeBreakdown?.totalAmount || amount),
          message: 'Payment initiated but no gateway configured. Please contact support.',
        });
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to initiate payment'));
      setGatewayLoading(false);
    } finally { setSubmitting(false); }
  };

  const resetForm = () => {
    setPaymentResult(null);
    setExpectedSettlementAt(null);
    setSelectedBeneficiary('');
    setSelectedCategory('');
    setSelectedOption('');
    setAmount('');
    setChargeBreakdown(null);
    setError('');
    setBillFile(null);
    setBillFileUrl('');
    setCouponInput('');
    setAppliedCoupon(null);
    setCouponMessage('');
    setCouponMessageType('');
  };

  if (paymentResult) {
    const isSuccess = paymentResult.success;
    const isPending = !isSuccess && paymentResult.message.includes('being processed');
    const isKycPending = isSuccess && paymentResult.message.includes('KYC / Onboarding');
    return (
      <MobileLayout userId={userId} userEmail={userEmail} onLogout={handleLogout}>
        <View className="px-4 py-6 items-center">
          <View className={`w-20 h-20 rounded-full items-center justify-center mb-4 ${isSuccess ? 'bg-green-50' : isPending ? 'bg-amber-50' : 'bg-red-50'}`}>
            {isSuccess ? <CheckCircle size={48} color="#16a34a" /> : isPending ? <Clock size={48} color="#d97706" /> : <XCircle size={48} color="#dc2626" />}
          </View>
          <Text className="text-xl font-bold text-gray-900">
            {isKycPending ? 'Payment Received - KYC Pending' : isSuccess ? 'Payment Successful!' : isPending ? 'Payment Pending' : 'Payment Failed'}
          </Text>
          <Text className="text-base text-gray-500 mt-1.5 text-center">
            {isKycPending
              ? 'Your payment was received successfully. Payout to the beneficiary will be processed after Merchant KYC / Onboarding is completed by the receiver.'
              : paymentResult.message}
          </Text>
          <View className="bg-white rounded-xl border border-gray-200 p-4 w-full mt-4 gap-2">
            <View className="flex-row justify-between">
              <Text className="text-sm text-gray-500">Reference</Text>
              <Text className="text-sm font-semibold text-gray-900">{paymentResult.reference}</Text>
            </View>
            <View className="flex-row justify-between">
              <Text className="text-sm text-gray-500">Amount</Text>
              <Text className="text-sm font-semibold text-gray-900">{`\u20B9${fmtAmt(paymentResult.totalAmount)}`}</Text>
            </View>
            {appliedCoupon && couponDiscountAmount > 0 && (
              <View className="flex-row justify-between">
                <Text className="text-sm text-green-600">Coupon Saved ({appliedCoupon.couponCode})</Text>
                <Text className="text-sm font-semibold text-green-600">- {`\u20B9${fmtAmt(couponDiscountAmount)}`}</Text>
              </View>
            )}
            {isSuccess && expectedSettlementAt && (
              <View className="flex-row justify-between">
                <Text className="text-sm text-gray-500">Expected Settlement Date</Text>
                <Text className="text-sm font-semibold text-gray-900">{fmtSettlementDateTime(expectedSettlementAt)}</Text>
              </View>
            )}
          </View>
          {isKycPending && (
            <View className="bg-amber-50 border border-amber-300 rounded-xl p-4 w-full mt-3 gap-1">
              <Text className="text-sm font-semibold text-amber-800">Awaiting Receiver KYC / Merchant Onboarding</Text>
              <Text className="text-xs text-amber-700 mt-1">
                A verification link will be sent to the receiver. Settlement will be completed once the receiver verifies their identity.
              </Text>
              <Text className="text-xs text-amber-700 mt-1">
                The receiver has been notified via email and SMS to complete their Merchant KYC verification. Once verified, the payout will be processed automatically.
                {selectedCat?.refund_after_hours ? ` If KYC is not completed within ${selectedCat.refund_after_hours} hours, the payment will be refunded after deducting convenience charges.` : ''}
              </Text>
              <Text className="text-xs text-amber-700 mt-2">
                Merchant KYC collection is carried out in accordance with applicable RBI guidelines. We maintain the confidentiality of merchant information and <Text className="font-bold">do not share it with the Income Tax Department</Text> or any other government agency, except where disclosure is required by applicable law or a lawful order.
              </Text>
            </View>
          )}
          <View className="flex-row gap-3 mt-5 w-full">
            <TouchableOpacity onPress={resetForm} className="flex-1 px-4 py-3 border border-gray-300 rounded-xl" activeOpacity={0.7} delayPressIn={0}>
              <Text className="text-base text-gray-700 font-medium text-center">New Payment</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => navigate('/mobile/my-transactions', { state: { userId, userEmail } })} className="flex-1 px-4 py-3 bg-[#8c76f0] rounded-xl" activeOpacity={0.7} delayPressIn={0}>
              <Text className="text-base text-white font-semibold text-center">View Transactions</Text>
            </TouchableOpacity>
          </View>
        </View>
      </MobileLayout>
    );
  }

  return (
    <MobileLayout userId={userId} userEmail={userEmail} onLogout={handleLogout}>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View className="px-4 py-4 gap-4">
          <Text className="text-xl font-bold text-gray-900">Make Payment</Text>

          {error ? (
            <View className="bg-red-50 border border-red-300 rounded-xl p-3 flex-row items-center gap-2">
              <AlertCircle size={18} color="#dc2626" />
              <Text className="text-sm text-red-700 flex-1">{error}</Text>
            </View>
          ) : null}

          {gatewayLoading ? (
            <View className="items-center py-12 gap-3">
              <ActivityIndicator size="large" color="#8c76f0" />
              <Text className="text-base text-gray-600 font-medium">Loading payment gateway...</Text>
              <Text className="text-sm text-gray-400">Please wait while we connect to the payment gateway.</Text>
            </View>
          ) : loading ? (
            <View className="items-center py-12">
              <ActivityIndicator size="large" color="#8c76f0" />
              <Text className="text-base text-gray-500 mt-2">Loading payment details...</Text>
            </View>
          ) : (
            <View className="gap-4 pb-24">
              {/* Step 1: Beneficiary */}
              <View>
                <Text className="text-sm font-semibold text-gray-700 mb-2">1. Select Beneficiary *</Text>
                <TouchableOpacity
                  onPress={() => { setShowBeneficiaryList(!showBeneficiaryList); setShowCategoryList(false); setShowOptionList(false); }}
                  className="flex-row items-center justify-between w-full px-4 py-3 border border-gray-300 rounded-xl bg-white"
                  activeOpacity={0.7} delayPressIn={0}
                >
                  <Text className={`text-base ${selectedBen ? 'text-gray-900' : 'text-gray-400'}`}>
                    {selectedBen ? `${selectedBen.full_name} (****${(selectedBen.bank_account || '').slice(-4)})` : 'Choose beneficiary...'}
                  </Text>
                  {showBeneficiaryList ? <ChevronUp size={18} color="#6b7280" /> : <ChevronDown size={18} color="#6b7280" />}
                </TouchableOpacity>
                <Modal visible={showBeneficiaryList} animationType="fade" transparent style={{ zIndex: 100 }}>
                  <View className="flex-1 bg-black/50 justify-center items-center p-4" style={{ zIndex: 100 }}>
                    <View className="bg-white rounded-2xl w-full max-h-[75%]">
                      <View className="flex-row items-center justify-between px-4 py-3 border-b border-gray-200">
                        <Text className="text-base font-semibold text-gray-900">Select Beneficiary</Text>
                        <TouchableOpacity onPress={() => setShowBeneficiaryList(false)} activeOpacity={0.7} delayPressIn={0}>
                          <X size={20} color="#6b7280" />
                        </TouchableOpacity>
                      </View>
                      <ScrollView nestedScrollEnabled>
                        {visibleBeneficiaries.length === 0 ? (
                          <View className="p-4 items-center">
                            <Text className="text-base text-gray-500">No active beneficiaries yet</Text>
                            <TouchableOpacity onPress={() => { setShowBeneficiaryList(false); navigate('/mobile/my-beneficiaries', { state: { userId, userEmail } }); }} activeOpacity={0.7} delayPressIn={0}>
                              <Text className="text-sm text-[#8c76f0] font-semibold mt-1.5">Add Payee</Text>
                            </TouchableOpacity>
                          </View>
                        ) : visibleBeneficiaries.map((b) => (
                          <TouchableOpacity
                            key={b.id}
                            onPress={() => { selection(); setSelectedBeneficiary(b.id); setShowBeneficiaryList(false); }}
                            className={`p-3.5 border-b border-gray-100 ${selectedBeneficiary === b.id ? 'bg-[#f3f0fe]' : ''}`}
                            activeOpacity={0.7} delayPressIn={0}
                          >
                            <Text className="text-base font-medium text-gray-900">{b.full_name}</Text>
                            <View className="flex-row items-center gap-2 mt-0.5">
                              <Landmark size={12} color="#9ca3af" />
                              <Text className="text-sm text-gray-500">{b.bank_name} - ****{(b.bank_account || '').slice(-4)}</Text>
                            </View>
                            <Text className="text-xs text-gray-400 mt-0.5">{b.ifsc} - {b.branch_name}</Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  </View>
                </Modal>
              </View>

              {/* Beneficiary details */}
              {selectedBen && (
                <View className="bg-blue-50 border border-blue-200 rounded-xl p-3 gap-1.5">
                  <View className="flex-row items-center gap-2">
                    <Landmark size={16} color="#2563eb" />
                    <Text className="text-sm font-semibold text-blue-900">Beneficiary Bank Details</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-blue-700">Account</Text>
                    <Text className="text-sm font-medium text-blue-900">{selectedBen.bank_account}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-blue-700">IFSC</Text>
                    <Text className="text-sm font-medium text-blue-900">{selectedBen.ifsc}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-blue-700">Bank</Text>
                    <Text className="text-sm font-medium text-blue-900">{selectedBen.bank_name}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-blue-700">Branch</Text>
                    <Text className="text-sm font-medium text-blue-900">{selectedBen.branch_name}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-blue-700">Type</Text>
                    <Text className="text-sm font-medium text-blue-900">{selectedBen.account_type}</Text>
                  </View>
                </View>
              )}

              {/* Step 2: Amount */}
              <View>
                <Text className="text-sm font-semibold text-gray-700 mb-2">2. Amount *</Text>
                <View className="flex-row items-center w-full px-4 py-3 border border-gray-300 rounded-xl bg-white">
                  <Text className="text-base text-gray-500 mr-2">{`\u20B9`}</Text>
                  <TextInput
                    value={amount}
                    onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))}
                    className="flex-1 text-base text-gray-900"
                    placeholder="0.00"
                    placeholderTextColor="#9ca3af"
                    keyboardType="decimal-pad"
                  />
                </View>
                {paymentLimits && (
                  <Text className="text-sm text-gray-500 mt-1.5">
                    Min: {`\u20B9${fmtAmt(paymentLimits.minimum_amount)}`} - Max: {`\u20B9${fmtAmt(paymentLimits.maximum_amount)}`}
                  </Text>
                )}
              </View>

              {/* Step 3: Payment Category */}
              <View>
                <Text className="text-sm font-semibold text-gray-700 mb-2">3. Payment Category *</Text>
                <TouchableOpacity
                  onPress={() => { setShowCategoryList(!showCategoryList); setShowBeneficiaryList(false); setShowOptionList(false); }}
                  className="flex-row items-center justify-between w-full px-4 py-3 border border-gray-300 rounded-xl bg-white"
                  activeOpacity={0.7} delayPressIn={0}
                >
                  <Text className={`text-base ${selectedCat ? 'text-gray-900' : 'text-gray-400'}`}>
                    {selectedCat?.category_name || 'Choose category...'}
                  </Text>
                  {showCategoryList ? <ChevronUp size={18} color="#6b7280" /> : <ChevronDown size={18} color="#6b7280" />}
                </TouchableOpacity>
                <Modal visible={showCategoryList} animationType="fade" transparent style={{ zIndex: 100 }}>
                  <View className="flex-1 bg-black/50 justify-center items-center p-4" style={{ zIndex: 100 }}>
                    <View className="bg-white rounded-2xl w-full max-h-[75%]">
                      <View className="flex-row items-center justify-between px-4 py-3 border-b border-gray-200">
                        <Text className="text-base font-semibold text-gray-900">Select Category</Text>
                        <TouchableOpacity onPress={() => setShowCategoryList(false)} activeOpacity={0.7} delayPressIn={0}>
                          <X size={20} color="#6b7280" />
                        </TouchableOpacity>
                      </View>
                      <ScrollView nestedScrollEnabled>
                        {categories.length === 0 ? (
                          <View className="p-4 items-center">
                            <Text className="text-base text-gray-500">No categories available</Text>
                          </View>
                        ) : categories.map((c) => (
                          <TouchableOpacity
                            key={c.id}
                            onPress={() => { selection(); setSelectedCategory(c.id); setShowCategoryList(false); }}
                            className={`p-3.5 border-b border-gray-100 ${selectedCategory === c.id ? 'bg-[#f3f0fe]' : ''}`}
                            activeOpacity={0.7} delayPressIn={0}
                          >
                            <View className="flex-row items-center gap-2">
                              <FileText size={16} color="#8c76f0" />
                              <Text className="text-base font-medium text-gray-900">{c.category_name}</Text>
                            </View>
                            {c.receiver_kyc_required && (
                              <Text className="text-xs text-amber-600 mt-0.5 ml-6">KYC required</Text>
                            )}
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  </View>
                </Modal>
              </View>

              {/* Settlement info for new card payments */}
              {selectedCat && (selectedCat.new_card_payment_delay_hours || 0) > 0 && (
                <View className="bg-amber-50 border border-amber-300 rounded-xl p-3 gap-2">
                  <View className="flex-row items-start gap-2">
                    <AlertCircle size={16} color="#d97706" />
                    <View className="flex-1 gap-1.5">
                      <Text className="text-xs text-amber-800 leading-relaxed">
                        As per RBI guidelines, payments made using a new credit card will be settled after {selectedCat.new_card_payment_delay_hours} hours.
                      </Text>
                    </View>
                  </View>
                </View>
              )}

              {/* Upload Agreement/Invoice/Bill */}
              <View>
                <Text className="text-sm font-semibold text-gray-700 mb-2">
                  Upload Agreement/Invoice/Bill {billRequired ? '*' : '(Optional)'}
                </Text>
                <Text className="text-xs text-gray-500 mb-2">PNG, JPEG, or PDF. Max size: 1 MB</Text>

                {/* Invoice verification info */}
                {invoiceCheck && invoiceCheck.canUsePreviousInvoice && (
                  <View className="bg-green-50 border border-green-200 rounded-xl p-3 mb-2 flex-row items-center gap-2">
                    <CheckCircle size={16} color="#16a34a" />
                    <Text className="text-xs text-green-800 flex-1">
                      A previously verified agreement/invoice is still valid
                      {invoiceCheck.lastConfirmedAt ? ` (verified on ${new Date(invoiceCheck.lastConfirmedAt).toLocaleDateString('en-IN')})` : ''}. No new upload needed.
                    </Text>
                  </View>
                )}
                {invoiceCheck && invoiceCheck.needsInvoiceUpload && invoiceCheck.invoiceRequired && (
                  <View className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-2 flex-row items-start gap-2">
                    <AlertCircle size={16} color="#d97706" />
                    <Text className="text-xs text-amber-800 flex-1">
                      {invoiceCheck.hasConfirmedInvoice
                        ? 'Your previous agreement/invoice verification has expired. Please upload a new one for verification.'
                        : 'An agreement/invoice is required for this payment and will be verified before settlement.'}
                    </Text>
                  </View>
                )}
                {billRequired && (selectedCat?.invoice_min_amount || 0) > 0 && (
                  <Text className="text-xs text-gray-500 mb-1.5">Invoice required for amounts ≥ ₹{fmtAmt(selectedCat?.invoice_min_amount || 0)}</Text>
                )}
                {billRequired && (selectedCat?.invoice_frequency_months || 0) > 0 && (
                  <Text className="text-xs text-gray-500 mb-1.5">Required every {selectedCat?.invoice_frequency_months} month(s) for this beneficiary</Text>
                )}

                {!billFile ? (
                  <TouchableOpacity
                    onPress={pickBillFile}
                    className="border-2 border-dashed border-gray-300 rounded-xl p-6 items-center"
                    activeOpacity={0.7} delayPressIn={0}
                  >
                    <Upload size={28} color="#9ca3af" />
                    <Text className="text-sm text-gray-500 mt-2">Tap to upload agreement/invoice/bill</Text>
                  </TouchableOpacity>
                ) : (
                  <View className="border-2 border-gray-300 rounded-xl p-4 flex-row items-center justify-between">
                    <View className="flex-row items-center gap-3 flex-1">
                      <FileText size={24} color="#8c76f0" />
                      <View className="flex-1">
                        <Text className="text-sm font-medium text-gray-900" numberOfLines={1}>{billFile.name}</Text>
                        <Text className="text-xs text-gray-500">{(billFile.size / 1024).toFixed(2)} KB</Text>
                      </View>
                    </View>
                    <TouchableOpacity onPress={() => { setBillFile(null); setBillFileUrl(''); }} activeOpacity={0.7} delayPressIn={0}>
                      <X size={20} color="#6b7280" />
                    </TouchableOpacity>
                  </View>
                )}
                {billRequired && !billFile && (
                  <Text className="text-xs text-amber-600 mt-1.5">Agreement/invoice/bill upload is required for this payment</Text>
                )}
              </View>

              {/* Monthly limit info */}
              {checkingMonthlyLimit && (
                <View className="flex-row items-center gap-2">
                  <ActivityIndicator size="small" color="#8c76f0" />
                  <Text className="text-sm text-gray-500">Checking monthly limit...</Text>
                </View>
              )}
              {monthlyLimitExceeded && monthlyLimitInfo && (
                <View className="bg-red-50 border border-red-300 rounded-xl p-3 gap-1.5">
                  <View className="flex-row items-center gap-2">
                    <AlertCircle size={16} color="#dc2626" />
                    <Text className="text-sm font-semibold text-red-800">Monthly Limit Reached</Text>
                  </View>
                  <Text className="text-xs text-red-700">
                    Maximum: \u20B9{fmtAmt(monthlyLimitInfo.max)} per beneficiary per month for "{selectedCat?.category_name || 'this category'}"
                  </Text>
                  <Text className="text-xs text-red-700">
                    Used this month: \u20B9{fmtAmt(monthlyLimitInfo.total)}
                  </Text>
                </View>
              )}

              {/* Step 4: Payment Option */}
              <View>
                <Text className="text-sm font-semibold text-gray-700 mb-2">4. Payment Option *</Text>
                <TouchableOpacity
                  onPress={() => { setShowOptionList(!showOptionList); setShowBeneficiaryList(false); setShowCategoryList(false); }}
                  className="flex-row items-center justify-between w-full px-4 py-3 border border-gray-300 rounded-xl bg-white"
                  activeOpacity={0.7} delayPressIn={0}
                >
                  <Text className={`text-base ${selectedOpt ? 'text-gray-900' : 'text-gray-400'}`}>
                    {selectedOpt?.category_name || 'Choose payment option...'}
                  </Text>
                  {showOptionList ? <ChevronUp size={18} color="#6b7280" /> : <ChevronDown size={18} color="#6b7280" />}
                </TouchableOpacity>
                <Modal visible={showOptionList} animationType="fade" transparent style={{ zIndex: 100 }}>
                  <View className="flex-1 bg-black/50 justify-center items-center p-4" style={{ zIndex: 100 }}>
                    <View className="bg-white rounded-2xl w-full max-h-[75%]">
                      <View className="flex-row items-center justify-between px-4 py-3 border-b border-gray-200">
                        <Text className="text-base font-semibold text-gray-900">Select Payment Option</Text>
                        <TouchableOpacity onPress={() => setShowOptionList(false)} activeOpacity={0.7} delayPressIn={0}>
                          <X size={20} color="#6b7280" />
                        </TouchableOpacity>
                      </View>
                      <ScrollView nestedScrollEnabled>
                        {paymentOptions.length === 0 ? (
                          <View className="p-4 items-center">
                            <Text className="text-base text-gray-500">No payment options available</Text>
                          </View>
                        ) : paymentOptions.map((o) => (
                          <TouchableOpacity
                            key={o.id}
                            onPress={() => { selection(); setSelectedOption(o.id); setShowOptionList(false); }}
                            className={`p-3.5 border-b border-gray-100 ${selectedOption === o.id ? 'bg-[#f3f0fe]' : ''}`}
                            activeOpacity={0.7} delayPressIn={0}
                          >
                            <View className="flex-row items-center gap-2">
                              <Wallet size={16} color="#8c76f0" />
                              <Text className="text-base font-medium text-gray-900">{o.category_name}</Text>
                            </View>
                            <Text className="text-xs text-gray-500 mt-0.5 ml-6">
                              Charges: {o.charges_percentage}% + GST{o.show_discount ? ` (Discount: ${o.discounted_charges_percentage}%)` : ''}
                            </Text>
                            {o.settlement_time ? (
                              <View className="flex-row items-center gap-1 mt-0.5 ml-6">
                                <Clock size={11} color="#9ca3af" />
                                <Text className="text-xs text-gray-400">Settlement: {o.settlement_time}</Text>
                              </View>
                            ) : null}
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  </View>
                </Modal>
              </View>

              {/* Terms & Conditions for selected payment option */}
              {selectedOpt?.terms_and_conditions ? (
                <View className="bg-gray-50 border border-gray-200 rounded-xl p-3 gap-1.5">
                  <Text className="text-xs font-semibold text-gray-900 mb-1">Terms &amp; Conditions</Text>
                  {selectedOpt.terms_and_conditions.split('\n').filter((l: string) => l.trim()).map((line: string, i: number) => (
                    <Text key={i} className="text-xs text-gray-600 leading-relaxed">{line}</Text>
                  ))}
                </View>
              ) : null}

              {/* Coupon Section */}
              <View className="gap-2">
                  {appliedCoupon ? (
                    <View className="bg-green-50 border border-green-300 rounded-xl p-3 gap-2">
                      <View className="flex-row items-center justify-between">
                        <View className="flex-row items-center gap-2 flex-1">
                          <Tag size={18} color="#16a34a" />
                          <Text className="text-sm font-semibold text-green-800 flex-1">{appliedCoupon.couponCode}</Text>
                        </View>
                        <TouchableOpacity onPress={removeCoupon} activeOpacity={0.7} delayPressIn={0}>
                          <X size={18} color="#16a34a" />
                        </TouchableOpacity>
                      </View>
                      <Text className="text-xs text-green-700">
                        You save {`\u20B9${fmtAmt(appliedCoupon.discountAmount || 0)}`} on this payment
                      </Text>
                    </View>
                  ) : (
                    <View className="flex-row items-center gap-2">
                      <View className="flex-row items-center flex-1 px-3 py-3 border border-gray-300 rounded-xl bg-white gap-2">
                        <Ticket size={18} color="#9ca3af" />
                        <TextInput
                          value={couponInput}
                          onChangeText={(v) => setCouponInput(v.toUpperCase())}
                          className="flex-1 text-sm text-gray-900"
                          placeholder="Enter coupon code"
                          placeholderTextColor="#9ca3af"
                          autoCapitalize="characters"
                          autoCorrect={false}
                        />
                      </View>
                      <TouchableOpacity
                        onPress={applyCoupon}
                        disabled={applyingCoupon}
                        className="px-4 py-3 bg-[#8c76f0] rounded-xl"
                        style={{ opacity: applyingCoupon ? 0.5 : 1 }}
                        activeOpacity={0.7} delayPressIn={0}
                      >
                        <Text className="text-white font-semibold text-sm">
                          {applyingCoupon ? '...' : 'Apply'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {couponMessageType === 'error' && couponMessage && !appliedCoupon && (
                    <View className="bg-red-50 border border-red-300 rounded-xl p-2.5 flex-row items-center gap-2">
                      <AlertCircle size={14} color="#dc2626" />
                      <Text className="text-xs text-red-700 flex-1">{couponMessage}</Text>
                    </View>
                  )}
                </View>

              {/* Charge breakdown with coupon discount */}
              {calculating ? (
                <View className="bg-gray-50 rounded-xl p-3 flex-row items-center gap-2">
                  <ActivityIndicator size="small" color="#8c76f0" />
                  <Text className="text-sm text-gray-500">Calculating charges...</Text>
                </View>
              ) : chargeBreakdown ? (
                <View className="bg-[#f3f0fe] border border-[#8c76f0]/20 rounded-xl p-4 gap-2">
                  <View className="flex-row items-center gap-2 mb-1">
                    <Calculator size={18} color="#8c76f0" />
                    <Text className="text-base font-semibold text-gray-900">Payment Summary</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-gray-600">Amount to Transfer</Text>
                    <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(chargeBreakdown.amount)}`}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-gray-600">{chargeBreakdown.surchargePercentage > 0 ? 'Charges & Surcharge' : 'Platform Charges'} ({chargeBreakdown.effectiveChargesPercentage}%)</Text>
                    <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(chargeBreakdown.charges)}`}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-gray-600">GST on Charges</Text>
                    <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(chargeBreakdown.gst)}`}</Text>
                  </View>
                  {chargeBreakdown.discountApplied && parseFloat(chargeBreakdown.discount) > 0 && (
                    <View className="flex-row justify-between">
                      <Text className="text-sm text-green-600">Discount</Text>
                      <Text className="text-sm font-medium text-green-600">- {`\u20B9${fmtAmt(chargeBreakdown.discount)}`}</Text>
                    </View>
                  )}
                  {appliedCoupon && couponDiscountAmount > 0 && (
                    <View className="flex-row justify-between">
                      <Text className="text-sm text-green-600">Coupon Discount ({appliedCoupon.couponCode})</Text>
                      <Text className="text-sm font-medium text-green-600">- {`\u20B9${fmtAmt(couponDiscountAmount)}`}</Text>
                    </View>
                  )}
                  <View className="flex-row justify-between pt-2 border-t border-gray-200">
                    <Text className="text-base font-bold text-gray-900">Total Payable</Text>
                    <Text className="text-base font-bold text-[#8c76f0]">{`\u20B9${fmtAmt(appliedCoupon ? finalTotalAfterCoupon.toFixed(2) : chargeBreakdown.totalAmount)}`}</Text>
                  </View>
                </View>
              ) : null}

              {/* KYC notice above Pay Now */}
              {kycStatus && !kycStatus.isVerified && (
                <View className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex-row items-start gap-2">
                  <AlertCircle size={16} color="#d97706" />
                  <Text className="text-sm text-amber-800 flex-1">
                    {(kycStatus.status === 'not_submitted' || kycStatus.status === 'incomplete' || kycStatus.status === 'rejected')
                      ? 'Please complete your KYC verification to make payments.'
                      : 'Your KYC documents are under review. Please wait for admin approval before making payments.'}
                  </Text>
                </View>
              )}

              {/* Submit */}
              <TouchableOpacity
                onPress={handleConfirm}
                disabled={submitting || calculating || uploadingBill || (kycStatus ? !kycStatus.isVerified : false)}
                className="w-full bg-[#8c76f0] rounded-xl py-3.5"
                style={{ opacity: submitting || calculating || uploadingBill || (kycStatus ? !kycStatus.isVerified : false) ? 0.5 : 1 }}
                activeOpacity={0.7} delayPressIn={0}
              >
                <Text className="text-white font-semibold text-center text-base">
                  {submitting ? 'Processing...' : 'Pay Now'}
                </Text>
              </TouchableOpacity>

              <View className="flex-row items-start gap-2 bg-blue-50 rounded-xl p-3">
                <Info size={16} color="#2563eb" />
                <Text className="text-sm text-blue-700 flex-1">
                  You will be redirected to the payment gateway to complete your payment securely.
                </Text>
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Checkout WebView Modal */}
      <Modal visible={showCheckout} animationType="slide" transparent={false} style={{ zIndex: 200 }} onRequestClose={() => {}}>
        <View style={[styles.checkoutContainer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.checkoutHeader}>
            <TouchableOpacity onPress={() => { closeCheckout(); handlePaymentDismiss(checkoutPaymentInfo); }} activeOpacity={0.7} delayPressIn={0}>
              <X size={24} color="#374151" />
            </TouchableOpacity>
            <Text style={styles.checkoutTitle}>Payment Gateway</Text>
            <View style={{ width: 24 }} />
          </View>
          {checkoutHtml ? (
            <WebView
              ref={webViewRef}
              source={{ html: checkoutHtml, baseUrl: 'https://checkout.paybycard.in' }}
              style={styles.webview}
              javaScriptEnabled
              domStorageEnabled
              onMessage={onCheckoutMessage}
              onNavigationStateChange={onCheckoutNavigationStateChange}
              startInLoadingState
              renderLoading={() => (
                <View style={styles.webviewLoading}>
                  <ActivityIndicator size="large" color="#8c76f0" />
                </View>
              )}
            />
          ) : null}
        </View>
      </Modal>

      {/* Confirm Modal */}
      <Modal visible={showConfirm} animationType="fade" transparent style={{ zIndex: 100 }}>
        <View className="flex-1 bg-black/60 justify-center items-center p-4" style={{ zIndex: 100 }}>
          <View className="bg-white rounded-2xl p-5 w-full max-w-sm gap-4">
            <View className="flex-row items-center gap-2">
              <ArrowUpRight size={22} color="#8c76f0" />
              <Text className="text-lg font-bold text-gray-900">Confirm Payment</Text>
            </View>
            <View className="gap-2">
              <View className="flex-row justify-between">
                <Text className="text-sm text-gray-500">Beneficiary</Text>
                <Text className="text-sm font-medium text-gray-900">{selectedBen?.full_name}</Text>
              </View>
              <View className="flex-row justify-between">
                <Text className="text-sm text-gray-500">Account</Text>
                <Text className="text-sm font-medium text-gray-900">****{(selectedBen?.bank_account || '').slice(-4)}</Text>
              </View>
              <View className="flex-row justify-between">
                <Text className="text-sm text-gray-500">Category</Text>
                <Text className="text-sm font-medium text-gray-900">{selectedCat?.category_name}</Text>
              </View>
              <View className="flex-row justify-between">
                <Text className="text-sm text-gray-500">Option</Text>
                <Text className="text-sm font-medium text-gray-900">{selectedOpt?.category_name}</Text>
              </View>
              {(() => {
                const st = selectedOpt?.settlement_time || selectedCat?.settlement_time || '';
                const expected = computeExpectedSettlementTimestamp(st, bankingHolidays);
                return expected ? (
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-gray-500">Expected Settlement Date</Text>
                    <Text className="text-sm font-medium text-gray-900">{fmtSettlementDateTime(expected)}</Text>
                  </View>
                ) : null;
              })()}
              <View className="flex-row justify-between">
                <Text className="text-sm text-gray-500">Amount</Text>
                <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(amount)}`}</Text>
              </View>
              {billFile && (
                <View className="flex-row justify-between">
                  <Text className="text-sm text-gray-500">Bill</Text>
                  <Text className="text-sm font-medium text-gray-900" numberOfLines={1}>{billFile.name}</Text>
                </View>
              )}
              {chargeBreakdown && (
                <>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-gray-500">{chargeBreakdown.surchargePercentage > 0 ? 'Charges & Surcharge' : 'Platform Charges'} ({chargeBreakdown.effectiveChargesPercentage}%)</Text>
                    <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(chargeBreakdown.charges)}`}</Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-sm text-gray-500">GST on Charges</Text>
                    <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(chargeBreakdown.gst)}`}</Text>
                  </View>
                  {appliedCoupon && couponDiscountAmount > 0 && (
                    <View className="flex-row justify-between">
                      <Text className="text-sm text-green-600">Coupon Discount ({appliedCoupon.couponCode})</Text>
                      <Text className="text-sm font-medium text-green-600">- {`\u20B9${fmtAmt(couponDiscountAmount)}`}</Text>
                    </View>
                  )}
                  <View className="flex-row justify-between pt-2 border-t border-gray-100">
                    <Text className="text-base font-semibold text-gray-900">Total Amount</Text>
                    <Text className="text-base font-bold text-[#8c76f0]">{`\u20B9${fmtAmt(appliedCoupon ? finalTotalAfterCoupon.toFixed(2) : chargeBreakdown.totalAmount)}`}</Text>
                  </View>
                </>
              )}
              {!chargeBreakdown && selectedOpt && (
                <>
                  {(() => {
                    const baseAmt = parseFloat(amount) || 0;
                    const useDiscounted = selectedOpt.show_discount;
                    const basePct = useDiscounted ? selectedOpt.discounted_charges_percentage : selectedOpt.charges_percentage;
                    const surchargePct = selectedOpt.business_surcharge_percentage || 0;
                    const surgePct = kycStatus?.businessCategorySurgeCharge || 0;
                    const effPct = basePct + surchargePct + surgePct;
                    const charges = (baseAmt * effPct) / 100;
                    const gst = (charges * selectedOpt.gst_percentage) / 100;
                    const total = baseAmt + charges + gst;
                    return (
                      <>
                        <View className="flex-row justify-between">
                          <Text className="text-sm text-gray-500">{(surchargePct > 0 || surgePct > 0) ? 'Charges & Surcharge' : 'Platform Charges'} ({effPct}%)</Text>
                          <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(charges.toFixed(2))}`}</Text>
                        </View>
                        <View className="flex-row justify-between">
                          <Text className="text-sm text-gray-500">GST on Charges</Text>
                          <Text className="text-sm font-medium text-gray-900">{`\u20B9${fmtAmt(gst.toFixed(2))}`}</Text>
                        </View>
                        <View className="flex-row justify-between pt-2 border-t border-gray-100">
                          <Text className="text-base font-semibold text-gray-900">Total Amount</Text>
                          <Text className="text-base font-bold text-[#8c76f0]">{`\u20B9${fmtAmt(total.toFixed(2))}`}</Text>
                        </View>
                      </>
                    );
                  })()}
                </>
              )}
            </View>
            <Text className="text-sm text-gray-500 text-center">
              You will be redirected to {selectedOpt?.gateway_name || 'the payment gateway'} to complete the payment.
            </Text>
            <View className="flex-row gap-3">
              <TouchableOpacity onPress={() => setShowConfirm(false)} className="flex-1 px-4 py-3 border border-gray-300 rounded-xl" activeOpacity={0.7} delayPressIn={0}>
                <Text className="text-base text-gray-700 font-medium text-center">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleSubmit} disabled={submitting} className="flex-1 px-4 py-3 bg-[#8c76f0] rounded-xl" activeOpacity={0.7} delayPressIn={0} style={{ opacity: submitting ? 0.5 : 1 }}>
                <Text className="text-base text-white font-semibold text-center">{submitting ? 'Processing...' : 'Confirm & Pay'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </MobileLayout>
  );
}

const styles = StyleSheet.create({
  checkoutContainer: {
    flex: 1,
    backgroundColor: '#fff',
    paddingTop: 0,
  },
  checkoutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e7eb',
  },
  checkoutTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
  },
  webview: {
    flex: 1,
  },
  webviewLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
