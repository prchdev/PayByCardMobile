import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Modal,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Gift, RefreshCw, AlertCircle, Clock, Users, Repeat, BadgeCheck,
  CreditCard, PackageCheck, PartyPopper,
} from 'lucide-react-native';
import MobileLayout from '../../components/mobile/MobileLayout';
import { useAuth } from '../../contexts/AuthContext';
import { useNav } from '../../hooks/useNav';
import { apiFetch, checkSessionExpired } from '../../utils/api';
import { getErrorMessage } from '../../utils/errorMessage';

interface RewardRow {
  id: string;
  amount: number;
  purpose: string;
  type: string;
  receivedOn: string;
  expiryDate?: string;
  usedOn?: string | null;
  state?: 'expired' | 'used';
}

interface RedemptionRow {
  id: string;
  amount: number;
  delivered: boolean;
  giftCardDetails: string | null;
  deliveredAt?: string | null;
  receivedOn: string;
  redeemedAt: string;
}

interface RewardsData {
  totals: {
    activeCount: number;
    activeTotal: number;
    claimedCount: number;
    claimedTotal: number;
  };
  redeem: {
    enabled: boolean;
    minRedeemAmount: number;
    canRedeem: boolean;
  };
  rewards: {
    active: RewardRow[];
    claimed: RewardRow[];
    redemption: RedemptionRow[];
  };
}

type TabKey = 'active' | 'claimed' | 'redemption';

// Redemption amounts must be whole multiples of 100 (server enforces too).
const REDEEM_STEP = 100;

function fmt(amount: number) {
  return amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

function TypeBadge({ type }: { type: string }) {
  const isWelcome = type === 'welcome';
  const Icon = isWelcome ? PartyPopper : Users;
  return (
    <View className={`flex-row items-center gap-1 px-2 py-0.5 rounded-full border ${isWelcome ? 'bg-pink-50 border-pink-200' : 'bg-blue-50 border-blue-200'}`}>
      <Icon size={11} color={isWelcome ? '#be185d' : '#1d4ed8'} />
      <Text className={`text-[11px] font-semibold ${isWelcome ? 'text-pink-700' : 'text-blue-700'}`}>
        {isWelcome ? 'Welcome' : 'Referral'}
      </Text>
    </View>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <View className="items-center py-12">
      <Gift size={40} color="#d1d5db" />
      <Text className="text-sm text-gray-400 mt-3 text-center px-6">{label}</Text>
    </View>
  );
}

export default function MobileMyRewards() {
  const { navigate, reset, route } = useNav();
  const { userId, userEmail } = (route.params || {}) as { userId?: string; userEmail?: string };
  const { logout } = useAuth();
  const insets = useSafeAreaInsets();

  const [data, setData] = useState<RewardsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('active');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemMessage, setRedeemMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [showRedeemModal, setShowRedeemModal] = useState(false);
  const [redeemAmount, setRedeemAmount] = useState('');

  const handleLogout = () => { logout(); reset('/mobile/login'); };

  const fetchRewards = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await apiFetch('get-my-rewards', { body: { userId } });
      await checkSessionExpired(res);
      const json = await res.json();
      if (res.ok) {
        setData(json);
        setError(null);
      } else {
        setError(json.error || 'Could not load your rewards. Please try again.');
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Could not reach the server. Please check your connection and try again.'));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) { navigate('/mobile/login'); return; }
    fetchRewards();
  }, [userId, fetchRewards]);

  const openRedeemModal = () => {
    setRedeemAmount('');
    setRedeemMessage(null);
    setShowRedeemModal(true);
  };

  const validateAmount = (value: number): string | null => {
    if (!Number.isFinite(value) || value <= 0 || value % REDEEM_STEP !== 0) {
      return 'Please enter a whole amount in multiples of 100 (e.g. 1,000 / 1,100 / 2,000 / 5,000).';
    }
    if (data && value > data.totals.activeTotal) {
      return `The amount cannot exceed your active balance of ₹${fmt(data.totals.activeTotal)}.`;
    }
    if (data && value < data.redeem.minRedeemAmount) {
      return `You need at least ₹${fmt(data.redeem.minRedeemAmount)} to redeem.`;
    }
    return null;
  };

  const submitRedeem = async () => {
    if (redeeming) return;
    const value = Math.floor(Number(redeemAmount));
    const validationError = validateAmount(value);
    if (validationError) {
      setRedeemMessage({ type: 'error', text: validationError });
      return;
    }

    setRedeeming(true);
    setRedeemMessage(null);
    try {
      const res = await apiFetch('redeem-rewards', { body: { userId, amount: value } });
      await checkSessionExpired(res);
      const json = await res.json();
      if (res.ok && json.success) {
        setRedeemMessage({
          type: 'success',
          text: `Successfully redeemed ₹${fmt(json.redeemedTotal)}. Your gift card details will appear in the Redemption tab once delivered.`,
        });
        setShowRedeemModal(false);
        await fetchRewards();
        setTab('redemption');
      } else {
        setRedeemMessage({ type: 'error', text: json.error || 'Could not redeem rewards. Please try again.' });
      }
    } catch {
      setRedeemMessage({ type: 'error', text: 'Could not reach the server. Please try again.' });
    } finally {
      setRedeeming(false);
    }
  };

  const totals = data?.totals;
  const rows: RewardRow[] =
    tab === 'active' ? data?.rewards.active ?? [] :
    tab === 'claimed' ? data?.rewards.claimed ?? [] :
    [];
  const redemptionRows = data?.rewards.redemption ?? [];

  const redeemDisabled = !data?.redeem.enabled || !data?.redeem.canRedeem;
  const remainingToRedeem = data ? Math.max(0, data.redeem.minRedeemAmount - (totals?.activeTotal ?? 0)) : 0;

  const entered = Math.floor(Number(redeemAmount));
  const amountValid = Number.isFinite(entered) && entered > 0 && entered % REDEEM_STEP === 0
    && !!data && entered <= data.totals.activeTotal && entered >= data.redeem.minRedeemAmount;

  const sortedRedemption = redemptionRows.slice().sort(
    (a, b) => new Date(b.redeemedAt || 0).getTime() - new Date(a.redeemedAt || 0).getTime()
  );
  const sortedRows = rows.slice().sort((a, b) => new Date(
    tab === 'claimed' ? (b.usedOn || b.expiryDate || 0) : (b.receivedOn || 0)
  ).getTime() - new Date(
    tab === 'claimed' ? (a.usedOn || a.expiryDate || 0) : (a.receivedOn || 0)
  ).getTime());

  const tabs: Array<[TabKey, string, number]> = [
    ['active', 'Active', totals?.activeCount ?? 0],
    ['claimed', 'Claimed', totals?.claimedCount ?? 0],
    ['redemption', 'Redemption', redemptionRows.length],
  ];

  const renderRewardCard = (r: RewardRow) => (
    <View key={r.id} className="bg-gray-50 rounded-xl border border-gray-200 p-3 gap-1">
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-bold text-gray-900">₹{fmt(r.amount)}</Text>
        <TypeBadge type={r.type} />
      </View>
      <Text className="text-sm text-gray-800">{r.purpose}</Text>
      <Text className="text-xs text-gray-500">Received: {fmtDate(r.receivedOn)}</Text>
      {tab === 'claimed' ? (
        <View className="flex-row items-center justify-between mt-0.5">
          <Text className="text-xs text-gray-500">Used/Expired: {fmtDate(r.usedOn || r.expiryDate)}</Text>
          {r.state === 'used'
            ? <Text className="text-xs font-semibold text-[#8c76f0]">Used</Text>
            : <Text className="text-xs text-gray-500">Expired</Text>}
        </View>
      ) : (
        <Text className="text-xs text-gray-500 mt-0.5">Expiry: {fmtDate(r.expiryDate)}</Text>
      )}
    </View>
  );

  const renderRedemptionCard = (r: RedemptionRow) => (
    <View key={r.id} className="bg-gray-50 rounded-xl border border-gray-200 p-3 gap-1.5">
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-bold text-gray-900">₹{fmt(r.amount)}</Text>
        {r.delivered ? (
          <View className="flex-row items-center gap-1">
            <PackageCheck size={13} color="#15803d" />
            <Text className="text-xs font-semibold text-green-700">Delivered</Text>
          </View>
        ) : (
          <Text className="text-xs font-semibold text-amber-700">Pending</Text>
        )}
      </View>
      <Text className="text-xs text-gray-500">Redeemed: {fmtDate(r.redeemedAt)}</Text>
      {r.delivered && r.giftCardDetails ? (
        <View className="flex-row items-start gap-1.5 mt-0.5">
          <CreditCard size={14} color="#8c76f0" />
          <Text className="flex-1 text-sm text-gray-800">{r.giftCardDetails}</Text>
        </View>
      ) : (
        <Text className="text-sm text-gray-400 italic mt-0.5">Awaiting gift card details</Text>
      )}
    </View>
  );

  return (
    <MobileLayout userId={userId} userEmail={userEmail} onLogout={handleLogout} showBack>
      <View className="px-4 py-4 gap-4">
        {/* Header */}
        <View>
          <Text className="text-xl font-bold text-gray-900">My Rewards</Text>
          <Text className="text-sm text-gray-500 mt-0.5">View your rewards and redeem them once you have enough.</Text>
        </View>

        {error && (
          <View className="bg-red-50 border-2 border-red-300 rounded-xl p-4 flex-row items-start gap-2">
            <AlertCircle size={18} color="#dc2626" />
            <Text className="flex-1 text-sm font-medium text-red-900">{error}</Text>
          </View>
        )}

        {loading ? (
          <View className="items-center justify-center py-24">
            <ActivityIndicator size="large" color="#8c76f0" />
          </View>
        ) : (
          <>
            {/* Summary + Redeem */}
            <View className="bg-white rounded-2xl border-2 border-gray-300 p-4">
              <View className="flex-row items-center gap-4">
                <View className="w-14 h-14 bg-purple-50 rounded-2xl items-center justify-center">
                  <Gift size={26} color="#8c76f0" />
                </View>
                <View className="flex-1">
                  <Text className="text-xs text-gray-500 font-semibold uppercase tracking-wide">Total Active Rewards</Text>
                  <Text className="text-2xl font-bold text-gray-900 mt-0.5">₹{fmt(totals?.activeTotal ?? 0)}</Text>
                  <Text className="text-xs text-gray-500">{totals?.activeCount ?? 0} active reward{(totals?.activeCount ?? 0) !== 1 ? 's' : ''}</Text>
                </View>
              </View>

              <View className="gap-2 mt-4">
                <TouchableOpacity
                  onPress={openRedeemModal}
                  disabled={redeemDisabled}
                  className="items-center justify-center flex-row gap-2 px-6 py-3 bg-[#8c76f0] rounded-xl"
                  activeOpacity={0.8}
                  delayPressIn={0}
                >
                  {redeeming
                    ? <ActivityIndicator size="small" color="#ffffff" />
                    : <Text className="text-white font-semibold text-sm">Redeem</Text>}
                </TouchableOpacity>
                {!data?.redeem.enabled ? (
                  <Text className="text-xs text-gray-500 text-center">Redemption is currently disabled.</Text>
                ) : !data?.redeem.canRedeem ? (
                  <Text className="text-xs text-gray-500 text-center">
                    Redeem from ₹{fmt(data.redeem.minRedeemAmount)}
                    {remainingToRedeem > 0 ? ` — ₹${fmt(remainingToRedeem)} more needed` : ''}
                  </Text>
                ) : (
                  <View className="flex-row items-center justify-center gap-1">
                    <BadgeCheck size={13} color="#16a34a" />
                    <Text className="text-xs text-green-600 font-medium">Eligible to redeem</Text>
                  </View>
                )}
              </View>
            </View>

            {redeemMessage && !showRedeemModal && (
              <View className={`p-4 rounded-xl border-2 flex-row items-start gap-2 ${
                redeemMessage.type === 'success' ? 'bg-green-50 border-green-300' : 'bg-red-50 border-red-300'
              }`}>
                {redeemMessage.type === 'success'
                  ? <BadgeCheck size={18} color="#16a34a" />
                  : <AlertCircle size={18} color="#dc2626" />}
                <Text className="flex-1 text-sm font-medium text-gray-900">{redeemMessage.text}</Text>
              </View>
            )}

            {/* Tabs */}
            <View className="flex-row items-center justify-between flex-wrap gap-2">
              <View className="flex-row bg-gray-100 rounded-xl p-1">
                {tabs.map(([key, label, count]) => (
                  <TouchableOpacity
                    key={key}
                    onPress={() => setTab(key)}
                    className={`flex-row items-center gap-1.5 px-3 py-2 rounded-lg ${
                      tab === key ? 'bg-white border-2 border-[#8c76f0]' : 'border-2 border-transparent'
                    }`}
                    activeOpacity={0.7} delayPressIn={0}
                  >
                    {key === 'active' && <Clock size={14} color={tab === key ? '#8c76f0' : '#4b5563'} />}
                    {key === 'claimed' && <AlertCircle size={14} color={tab === key ? '#8c76f0' : '#4b5563'} />}
                    {key === 'redemption' && <Repeat size={14} color={tab === key ? '#8c76f0' : '#4b5563'} />}
                    <Text className={`text-xs font-medium ${tab === key ? 'text-[#8c76f0]' : 'text-gray-600'}`}>{label}</Text>
                    <View className="bg-gray-200 px-1.5 py-0.5 rounded-full">
                      <Text className="text-[10px] text-gray-600">{count}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                onPress={fetchRewards}
                className="flex-row items-center gap-1.5 px-3 py-2 border border-gray-200 rounded-lg bg-white"
                activeOpacity={0.7} delayPressIn={0}
              >
                <RefreshCw size={14} color="#4b5563" />
                <Text className="text-xs text-gray-600">Refresh</Text>
              </TouchableOpacity>
            </View>

            {/* Lists */}
            <View className="gap-3 pb-2">
              {tab === 'redemption' ? (
                sortedRedemption.length === 0
                  ? <EmptyState label="No redemptions yet." />
                  : sortedRedemption.map(renderRedemptionCard)
              ) : sortedRows.length === 0 ? (
                <EmptyState label={`No ${tab} rewards right now.`} />
              ) : (
                sortedRows.map(renderRewardCard)
              )}
            </View>
          </>
        )}
      </View>

      {/* Redeem Amount Modal */}
      <Modal visible={showRedeemModal} transparent animationType="fade" onRequestClose={() => { if (!redeeming) setShowRedeemModal(false); }}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 justify-center bg-black/50 p-4" style={{ paddingBottom: insets.bottom }}>
          <View className="bg-white rounded-2xl border-2 border-gray-300 p-5 w-full max-w-md self-center">
            <View className="flex-row items-center gap-3 mb-4">
              <View className="w-10 h-10 bg-purple-50 rounded-xl items-center justify-center">
                <Gift size={18} color="#8c76f0" />
              </View>
              <View className="flex-1">
                <Text className="text-base font-semibold text-gray-900">Redeem Rewards</Text>
                <Text className="text-xs text-gray-500">Enter the amount you want to redeem</Text>
              </View>
            </View>

            <Text className="text-sm font-medium text-gray-700 mb-2">Redemption Amount (₹)</Text>
            <View className="flex-row items-center border-2 border-gray-300 rounded-xl px-3">
              <Text className="text-gray-400 mr-2">₹</Text>
              <TextInput
                className="flex-1 py-2.5 text-sm text-gray-900"
                keyboardType="number-pad"
                value={redeemAmount}
                onChangeText={setRedeemAmount}
                placeholder="e.g. 1000"
                placeholderTextColor="#9ca3af"
                autoFocus
              />
            </View>
            <Text className="text-xs text-gray-500 mt-1.5">
              Must be a multiple of 100. Active balance: <Text className="font-semibold text-gray-700">₹{fmt(totals?.activeTotal ?? 0)}</Text>
              {data?.redeem.minRedeemAmount ? (
                <> — minimum: <Text className="font-semibold text-gray-700">₹{fmt(data.redeem.minRedeemAmount)}</Text></>
              ) : null}
            </Text>

            {redeemMessage?.type === 'error' && (
              <View className="mt-3 p-3 rounded-xl border-2 border-red-300 bg-red-50 flex-row items-start gap-2">
                <AlertCircle size={15} color="#dc2626" />
                <Text className="flex-1 text-sm font-medium text-red-900">{redeemMessage.text}</Text>
              </View>
            )}

            <View className="flex-row justify-end gap-3 mt-5">
              <TouchableOpacity
                onPress={() => { setShowRedeemModal(false); setRedeemMessage(null); }}
                disabled={redeeming}
                className="px-5 py-2.5 border-2 border-gray-200 rounded-xl"
                activeOpacity={0.7} delayPressIn={0}
              >
                <Text className="text-sm font-medium text-gray-600">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={submitRedeem}
                disabled={redeeming || !amountValid}
                className={`flex-row items-center gap-1.5 px-5 py-2.5 rounded-xl ${redeeming || !amountValid ? 'bg-[#8c76f0]/40' : 'bg-[#8c76f0]'}`}
                activeOpacity={0.8} delayPressIn={0}
              >
                {redeeming
                  ? <ActivityIndicator size="small" color="#ffffff" />
                  : <BadgeCheck size={15} color="#ffffff" />}
                <Text className="text-white font-semibold text-sm">Confirm Redeem</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </MobileLayout>
  );
}
