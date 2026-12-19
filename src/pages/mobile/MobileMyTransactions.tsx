import { useEffect, useState, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, RefreshControl, Platform, Clipboard } from 'react-native';
import { Clock, CircleCheck as CheckCircle, Circle as XCircle, RefreshCw, CircleAlert as AlertCircle, ChevronDown, ChevronUp, Factory as History, Download, Copy, Check } from 'lucide-react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { StorageAccessFramework, writeAsStringAsync as legacyWriteAsync } from 'expo-file-system/legacy';
import MobileLayout from '../../components/mobile/MobileLayout';
import { useAuth } from '../../contexts/AuthContext';
import { useNav } from '../../hooks/useNav';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../../utils/config';
import { buildAuthHeaders, checkSessionExpired } from '../../utils/api';
import { fmtSettlementDateOnly, fmtSettlementDateTime } from '../../utils/settlementDate';

interface Transaction {
  id: string; payment_reference: string; amount: string; total_amount: string;
  status: string; display_status: string; card_type: string | null;
  created_at: string; completed_at: string | null;
  expected_settlement_date?: string | null;
  expected_settlement_at?: string | null;
  beneficiary_details: any; selected_payment_option: any;
  payout: {
    id: string; status: string; payout_reference: string | null;
    completed_at: string | null; utr_number: string | null;
    refund_reason: string | null; refunded_at: string | null;
  } | null;
  merchant_kyc_url?: string | null;
}

const STATUS_CFG: Record<string, { label: string; color: string; dot: string }> = {
  completed: { label: 'Completed', color: '#15803d', dot: '#22c55e' },
  failed: { label: 'Failed', color: '#dc2626', dot: '#ef4444' },
  cancelled: { label: 'Failed', color: '#dc2626', dot: '#ef4444' },
  processing: { label: 'Processing', color: '#2563eb', dot: '#3b82f6' },
  pending: { label: 'Processing', color: '#2563eb', dot: '#3b82f6' },
  card_verification_pending: { label: 'Card Verification Pending', color: '#d97706', dot: '#f59e0b' },
  card_in_review: { label: 'Card In Review', color: '#d97706', dot: '#f59e0b' },
  card_verification_failed: { label: 'Card Verification Failed', color: '#dc2626', dot: '#ef4444' },
  merchant_kyc_pending: { label: 'Merchant KYC Pending', color: '#d97706', dot: '#f59e0b' },
  merchant_kyc_review: { label: 'Merchant KYC In Review', color: '#d97706', dot: '#f59e0b' },
  merchant_kyc_failed: { label: 'Merchant KYC Failed', color: '#dc2626', dot: '#ef4444' },
  on_hold: { label: 'On Hold', color: '#d97706', dot: '#f59e0b' },
  settlement_pending: { label: 'Settlement Pending', color: '#2563eb', dot: '#60a5fa' },
  settlement_in_progress: { label: 'Settlement In Progress', color: '#2563eb', dot: '#60a5fa' },
  to_be_refunded: { label: 'To Be Refund', color: '#e11d48', dot: '#f43f5e' },
  refunded: { label: 'Refunded', color: '#ea580c', dot: '#fb923c' },
  refund_pending: { label: 'To Be Refund', color: '#e11d48', dot: '#f43f5e' },
};

function fmtAmt(v: string | number) {
  return parseFloat(String(v || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(dateStr: string) {
  return new Date(dateStr).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

const RECEIPT_STATUSES = new Set(['completed', 'refunded']);

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <View className="flex-row justify-between items-start">
      <Text className="text-xs text-gray-500 shrink-0 mr-2">{label}</Text>
      <Text className={`text-xs font-medium text-gray-900 text-right flex-1 ${mono ? 'font-mono' : ''}`} numberOfLines={2}>{value}</Text>
    </View>
  );
}

export default function MobileMyTransactions() {
  const { navigate, reset, route } = useNav();
  const { userId, userEmail } = (route.params || {}) as { userId?: string; userEmail?: string };
  const { logout } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedTxnId, setCopiedTxnId] = useState<string | null>(null);

  const copyMerchantKycLink = (txn: Transaction) => {
    if (!txn.merchant_kyc_url) return;
    Clipboard.setString(txn.merchant_kyc_url);
    setCopiedTxnId(txn.id);
    setTimeout(() => setCopiedTxnId(null), 2000);
  };

  useEffect(() => {
    if (!userId) { navigate('/mobile/login'); return; }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (userId) fetchTransactions();
    }, [userId])
  );

  const fetchTransactions = async (statusFilter?: string) => {
    const effectiveFilter = statusFilter !== undefined ? statusFilter : filter;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/get-user-transactions`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ userId, page: 1, limit: 50, status: effectiveFilter }),
      });
      await checkSessionExpired(res);
      const data = await res.json();
      if (res.ok) setTransactions(data.payments || []);
    } catch {} finally { setLoading(false); setRefreshing(false); }
  };

  const onRefresh = () => { setRefreshing(true); fetchTransactions(); };

  const handleLogout = () => { logout(); reset('/mobile/login'); };

  const handleDownloadInvoice = async (txn: Transaction) => {
    setDownloadingId(txn.id);
    setDownloadError(null);
    try {
      const isRefund = (txn.display_status || txn.status) === 'refunded';
      const res = await fetch(`${SUPABASE_URL}/functions/v1/generate-invoice-pdf`, {
        method: 'POST',
        headers: await buildAuthHeaders(),
        body: JSON.stringify({ payment_id: txn.id, invoice_type: isRefund ? 'refund' : 'settlement' }),
      });
      const data = await res.json();
      if (!res.ok || !data.pdf_base64) {
        throw new Error(data.error || 'Could not generate invoice');
      }
      const pdfBytes = Uint8Array.from(atob(data.pdf_base64), c => c.charCodeAt(0));
      const fileName = `invoice-${txn.payment_reference}.pdf`;
      if (Platform.OS === 'android' && StorageAccessFramework.requestDirectoryPermissionsAsync) {
        const perms = await StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!perms.granted) return;
        const fileUri = await StorageAccessFramework.createFileAsync(
          perms.directoryUri, fileName, 'application/pdf'
        );
        await legacyWriteAsync(fileUri, data.pdf_base64, { encoding: 'base64' });
      } else {
        const file = new File(Paths.cache, fileName);
        file.write(pdfBytes);
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(file.uri, {
            mimeType: 'application/pdf',
            dialogTitle: 'Download Invoice',
            UTI: 'com.adobe.pdf',
          });
        } else if (Platform.OS === 'web') {
          const link = document.createElement('a');
          link.href = `data:application/pdf;base64,${data.pdf_base64}`;
          link.download = fileName;
          link.click();
        } else {
          setDownloadError('Sharing is not available on this device');
        }
      }
    } catch (err: any) {
      setDownloadError(err?.message || 'Failed to download invoice');
    } finally {
      setDownloadingId(null);
    }
  };

  const filters = [
    { label: 'All', value: 'all' },
    { label: 'Completed', value: 'completed' },
    { label: 'Processing', value: 'processing' },
    { label: 'Card Verification Pending', value: 'card_verification_pending' },
    { label: 'Card In Review', value: 'card_in_review' },
    { label: 'Merchant KYC Pending', value: 'merchant_kyc_pending' },
    { label: 'Merchant KYC In Review', value: 'merchant_kyc_review' },
    { label: 'Settlement Pending', value: 'settlement_pending' },
    { label: 'Settlement In Progress', value: 'settlement_in_progress' },
    { label: 'To Be Refund', value: 'refund_pending' },
    { label: 'Refunded', value: 'refunded' },
    { label: 'Failed', value: 'failed' },
  ];

  return (
    <MobileLayout userId={userId} userEmail={userEmail} onLogout={handleLogout}>
      <View className="px-4 py-3 gap-3">
        <Text className="text-lg font-bold text-gray-900">Transaction History</Text>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row">
          <View className="flex-row gap-2">
            {filters.map(f => (
              <TouchableOpacity
                key={f.value}
                onPress={() => { setFilter(f.value); setLoading(true); fetchTransactions(f.value); }}
                className={`px-3 py-1.5 rounded-full ${filter === f.value ? 'bg-[#8c76f0]' : 'bg-gray-100'}`}
                activeOpacity={0.7} delayPressIn={0}
              >
                <Text className={`text-xs font-semibold ${filter === f.value ? 'text-white' : 'text-gray-600'}`}>{f.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>

        {loading ? (
          <View className="items-center py-12">
            <ActivityIndicator size="small" color="#8c76f0" />
            <Text className="text-sm text-gray-500 mt-2">Loading transactions...</Text>
          </View>
        ) : transactions.length === 0 ? (
          <View className="items-center py-16">
            <View className="w-16 h-16 rounded-full bg-gray-100 items-center justify-center mb-3">
              <History size={32} color="#d1d5db" />
            </View>
            <Text className="text-sm font-semibold text-gray-700">No transactions found</Text>
            <TouchableOpacity onPress={() => navigate('/mobile/make-payment', { state: { userId, userEmail } })} activeOpacity={0.7} delayPressIn={0}>
              <View className="mt-3 px-4 py-2 bg-[#8c76f0] rounded-lg">
                <Text className="text-white text-sm font-semibold">Make Payment</Text>
              </View>
            </TouchableOpacity>
          </View>
        ) : (
          <ScrollView
            className="flex-1"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          >
            <View className="gap-2 pb-4">
              {transactions.map((txn) => {
                const ds = txn.display_status || txn.status;
                const cfg = STATUS_CFG[ds] || STATUS_CFG.processing;
                const isExpanded = expandedId === txn.id;
                return (
                  <TouchableOpacity
                    key={txn.id}
                    onPress={() => setExpandedId(isExpanded ? null : txn.id)}
                    className="bg-white rounded-xl border border-gray-200 p-3"
                    activeOpacity={0.9}
                  >
                    <View className="flex-row items-center gap-3">
                      <View className={`w-8 h-8 rounded-lg items-center justify-center ${
                        ds === 'completed' || ds === 'refunded' ? 'bg-green-50' : ds === 'failed' || ds === 'cancelled' || ds === 'card_verification_failed' || ds === 'merchant_kyc_failed' ? 'bg-red-50' :
                        ds === 'card_verification_pending' || ds === 'card_in_review' || ds === 'merchant_kyc_pending' || ds === 'merchant_kyc_review' || ds === 'on_hold' || ds === 'refund_pending' || ds === 'to_be_refunded' ? 'bg-amber-50' : 'bg-blue-50'}`}>
                        <View className="w-2 h-2 rounded-full" style={{ backgroundColor: cfg.dot }} />
                      </View>
                      <View className="flex-1">
                        <Text className="text-sm font-semibold text-gray-900" numberOfLines={1}>
                          {txn.beneficiary_details?.full_name || 'Unknown'}
                        </Text>
                        <Text className="text-[10px] text-blue-600">{txn.payment_reference}</Text>
                      </View>
                      <View>
                        <Text className="text-sm font-bold text-gray-900">{`\u20B9${fmtAmt(txn.total_amount)}`}</Text>
                        <Text className="text-[10px] text-right" style={{ color: cfg.color }}>{cfg.label}</Text>
                      </View>
                      {isExpanded ? <ChevronUp size={14} color="#9ca3af" /> : <ChevronDown size={14} color="#9ca3af" />}
                    </View>
                    {isExpanded && (
                      <View className="mt-3 pt-3 border-t border-gray-100 gap-1.5">
                        <View className="flex-row justify-between">
                          <Text className="text-xs text-gray-500">Amount</Text>
                          <Text className="text-xs font-medium text-gray-900">{`\u20B9${fmtAmt(txn.amount)}`}</Text>
                        </View>
                        <View className="flex-row justify-between">
                          <Text className="text-xs text-gray-500">Date</Text>
                          <Text className="text-xs font-medium text-gray-900">{fmtDate(txn.created_at)}</Text>
                        </View>
                        {(txn.selected_payment_option?.category_name || txn.card_type) && (
                          <View className="flex-row justify-between">
                            <Text className="text-xs text-gray-500">Payment Option</Text>
                            <Text className="text-xs font-medium text-gray-900" numberOfLines={1}>
                              {txn.selected_payment_option?.category_name || txn.card_type}
                            </Text>
                          </View>
                        )}
                        {txn.beneficiary_details && (
                          <View className="flex-row justify-between">
                            <Text className="text-xs text-gray-500">Account</Text>
                            <Text className="text-xs font-medium text-gray-900" numberOfLines={1}>
                              {txn.beneficiary_details.bank_account || 'N/A'}
                            </Text>
                          </View>
                        )}
                        {(ds === 'card_verification_pending' || ds === 'card_in_review') && (
                          <View className="bg-amber-50 rounded-lg p-2.5 gap-1">
                            <Text className="text-xs font-semibold text-amber-800">Steps to verify your card:</Text>
                            <Text className="text-xs text-amber-800">App/Website → More/Menu → My Cards → Verify Cards</Text>
                          </View>
                        )}
                        {ds === 'merchant_kyc_pending' && txn.merchant_kyc_url && (
                          <View className="bg-amber-50 rounded-lg p-2.5 gap-1.5">
                            <Text className="text-xs font-semibold text-amber-800">Merchant KYC link:</Text>
                            <Text className="text-xs text-amber-800" numberOfLines={2}>{txn.merchant_kyc_url}</Text>
                            <TouchableOpacity
                              onPress={() => copyMerchantKycLink(txn)}
                              className="flex-row items-center gap-1 self-start mt-0.5"
                              activeOpacity={0.7} delayPressIn={0}
                            >
                              {copiedTxnId === txn.id
                                ? <Check size={13} color="#15803d" />
                                : <Copy size={13} color="#92400e" />}
                              <Text className={`text-xs font-semibold ${copiedTxnId === txn.id ? 'text-green-700' : 'text-amber-800'}`}>
                                {copiedTxnId === txn.id ? 'Link Copied!' : 'Copy Link'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                        {ds === 'completed' && (() => {
                          const completedOn = txn.completed_at || txn.payout?.completed_at || null;
                          return (
                            <>
                              {completedOn && (
                                <View className="flex-row justify-between">
                                  <Text className="text-xs text-gray-500">Completion Date</Text>
                                  <Text className="text-xs font-medium text-gray-900">{fmtDate(completedOn)}</Text>
                                </View>
                              )}
                              {txn.payout?.utr_number && (
                                <DetailRow label="UTR Number" value={txn.payout.utr_number} mono />
                              )}
                            </>
                          );
                        })()}
                        {(ds === 'refunded' || ds === 'to_be_refunded' || ds === 'refund_pending') && (() => {
                          const refundedOn = txn.payout?.refunded_at || txn.payout?.completed_at || null;
                          return (
                            <>
                              {refundedOn && (
                                <View className="flex-row justify-between">
                                  <Text className="text-xs text-gray-500">Refund Date</Text>
                                  <Text className="text-xs font-medium text-gray-900">{fmtDate(refundedOn)}</Text>
                                </View>
                              )}
                              {txn.payout?.payout_reference && (
                                <DetailRow label="Refund Id" value={txn.payout.payout_reference} mono />
                              )}
                              {ds !== 'refunded' && (
                                <View className="gap-1">
                                  {txn.created_at && (
                                    <View className="flex-row justify-between">
                                      <Text className="text-xs text-gray-500">Expected Refund Date</Text>
                                      <Text className="text-xs font-medium text-gray-900">
                                        {fmtSettlementDateOnly(new Date(new Date(txn.created_at).getTime() + 14 * 86400000).toISOString())}
                                      </Text>
                                    </View>
                                  )}
                                  <Text className="text-xs text-orange-700">
                                    Refund will be credited to the original payment method. Processing time may vary by bank (typically 5-7 business days).
                                  </Text>
                                </View>
                              )}
                            </>
                          );
                        })()}
                        {!['completed', 'refunded', 'to_be_refunded', 'refund_pending', 'failed', 'cancelled'].includes(ds) && (txn.expected_settlement_at || txn.expected_settlement_date) && (() => {
                          const iso = txn.expected_settlement_at || `${txn.expected_settlement_date}T17:30:00.000Z`;
                          return (
                            <View className="flex-row justify-between">
                              <Text className="text-xs text-gray-500">Expected Settlement Date</Text>
                              <Text className="text-xs font-medium text-gray-900">{fmtSettlementDateTime(iso)}</Text>
                            </View>
                          );
                        })()}
                        {RECEIPT_STATUSES.has(ds) && (
                          <View className="mt-1">
                            <TouchableOpacity
                              onPress={() => handleDownloadInvoice(txn)}
                              disabled={downloadingId === txn.id}
                              className="flex-row items-center justify-center gap-1.5 bg-[#8c76f0] rounded-lg py-2"
                              activeOpacity={0.7} delayPressIn={0}
                            >
                              {downloadingId === txn.id ? (
                                <ActivityIndicator size="small" color="#ffffff" />
                              ) : (
                                <>
                                  <Download size={14} color="#ffffff" />
                                  <Text className="text-white text-xs font-semibold">Download Invoice</Text>
                                </>
                              )}
                            </TouchableOpacity>
                            {downloadError && downloadingId !== txn.id && (
                              <Text className="text-xs text-red-600 mt-1 text-center">{downloadError}</Text>
                            )}
                          </View>
                        )}
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        )}
      </View>
    </MobileLayout>
  );
}
