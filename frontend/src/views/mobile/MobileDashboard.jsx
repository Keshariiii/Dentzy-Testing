/**
 * MobileDashboard — Native app-style mobile dentist portal (< 768px).
 * Pure SVG icons (zero emojis), separated error domains, AbortController
 * + debounced search, status filtering, and clinical slip/WhatsApp truth.
 */
'use client';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../../context/AuthContext';
import { Skeleton, SkeletonGroup } from '../../components/Skeleton';
import {
  RecentOrdersSkeleton,
  PipelineCardSkeleton,
  BalanceCardSkeleton,
  MobileCompactCardSkeleton,
} from '../../components/SkeletonBlocks';
import MobileHeader from '../../components/mobile/MobileHeader';
import { TwentyFirstBottomNav } from '../../components/ui/twentyfirst-bottom-nav';
import { TwentyFirstSegmentedTabs } from '../../components/ui/twentyfirst-segmented-tabs';
import OrderDetailModal from '../../components/OrderDetailModal';
import PaymentDetailModal from '../../components/PaymentDetailModal';
import ConfirmDialog from '../../components/ConfirmDialog';
import PrintableInvoice from '../../components/common/PrintableInvoice';
import useDashboardUrlState from '../../hooks/useDashboardUrlState';
import EmptyState from '../../components/common/EmptyState';
import { formatINR, formatDate, formatDoctorName } from '../../utils/format';
import { getOrderPrice } from '../../utils/pricing';
import { openInvoiceWindow } from '../../utils/appleCompat';
import './MobileDashboard.css';
import ProductionPipeline from '../../components/common/ProductionPipeline';
import BalanceCreditCard from '../../components/common/BalanceCreditCard';
import { RangeFilterMenu } from '../../components/common/MonthFilterBar';
import LabSupportBar from '../../components/common/LabSupportBar';
import CompletedOrdersView from '../../components/dashboard/CompletedOrdersView';
import DentistProfileView from '../../components/dashboard/DentistProfileView';
import TwentyFirstIconButton from '../../components/ui/twentyfirst-icon-button';
import { DentzyKpiRow, DentzyStatusPill } from '../../components/common/DentzyCard';
import DentzySearchBar from '../../components/common/DentzySearchBar';
import { Icons } from '../../components/common/DashboardIcons';
import { TICKER_MESSAGES, PAYMENT_RANGE_OPTIONS } from '../../components/dashboard/shared/constants';
import TwentyFirstNoticeBar from '../../components/ui/twentyfirst-notice-bar';
import DentistWelcomeBanner from '../../components/common/DentistWelcomeBanner';
import { triggerBirthdayConfettiOnce } from '../../utils/birthdayConfetti';

/* ============================================================
   TABS CONFIG — feeds TwentyFirstBottomNav
============================================================ */
const DENTIST_NAV_ITEMS = [
  { key: 'dashboard', label: 'Overview',  icon: (active) => Icons.dashboard(active ? 20 : 19) },
  { key: 'orders',    label: 'Orders',    icon: (active) => Icons.labOrder(active ? 20 : 19) },
  { key: 'payments',  label: 'Payments',  icon: (active) => Icons.payments(active ? 20 : 19) },
  { key: 'profile',   label: 'Profile',   icon: (active) => Icons.user(active ? 20 : 19) },
];

const isCompletedOrder = (order) =>
  (order?.status || '').toLowerCase() === 'completed' || order?.stage === 'completed';

const isActiveOrder = (order) => {
  const status = (order?.status || '').toLowerCase();
  return !isCompletedOrder(order) && status !== 'cancelled';
};

/* ============================================================
   MAIN COMPONENT
============================================================ */
const MobileDashboard = () => {
  const router = useRouter();
  const { user, logout, authFetch, DASH_URL } = useAuth();

  const [activeTab, setActiveTab] = useDashboardUrlState('tab', 'dashboard');
  const [profileResetTick, setProfileResetTick] = useState(0);
  const [search, setSearch] = useState('');
  const [paySearch, setPaySearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [stats, setStats] = useState(null);
  const [orders, setOrders] = useState([]);
  const [payments, setPayments] = useState([]);
  const [batches, setBatches] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [statsError, setStatsError] = useState(null);
  const [ordersError, setOrdersError] = useState(null);
  const [paymentsError, setPaymentsError] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [statementModal, setStatementModal] = useState(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [unpaidMonthFilter, setUnpaidMonthFilter] = useState('');
  const [unpaidRangeFilter, setUnpaidRangeFilter] = useState('all');
  const [batchRangeFilter, setBatchRangeFilter] = useState('all');
  const [noticeData, setNoticeData] = useState({ enabled: true, messages: TICKER_MESSAGES });

  const abortRefs = useRef({});
  const searchDebounceRef = useRef(null);
  const prevSearchRef = useRef(search);
  const lastFocusRefreshRef = useRef(0);

  const beginRequest = useCallback((key) => {
    abortRefs.current[key]?.abort();
    const controller = new AbortController();
    abortRefs.current[key] = controller;
    return controller.signal;
  }, []);

  useEffect(() => {
    const controllers = abortRefs.current;
    return () => {
      clearTimeout(searchDebounceRef.current);
      Object.values(controllers).forEach((c) => c?.abort());
    };
  }, []);

  const userName = user?.name || 'Doctor';

  const fetchNotice = useCallback(async () => {
    const signal = beginRequest('notice');
    try {
      const res = await authFetch(`${DASH_URL}/notice`, { signal });
      if (signal.aborted) return;
      if (res.ok) {
        const d = await res.json();
        if (signal.aborted) return;
        const isBirthday = Boolean(d.isBirthday);
        setNoticeData({
          enabled: isBirthday ? true : d.enabled !== false,
          isBirthday,
          messages: d.messages?.length ? d.messages : TICKER_MESSAGES,
        });
        if (isBirthday && d.birthdayDate) {
          triggerBirthdayConfettiOnce(user?.id || user?._id || 'dentist', d.birthdayDate);
        }
      }
    } catch { /* fallback to defaults already set */ }
  }, [authFetch, DASH_URL, user?.id, user?._id, beginRequest]);

  useEffect(() => {
    if (user) fetchNotice();
  }, [user, fetchNotice]);

  const fetchStats = useCallback(async () => {
    const signal = beginRequest('stats');
    setStatsError(null);
    try {
      const q = !unpaidMonthFilter && unpaidRangeFilter && unpaidRangeFilter !== 'all'
        ? `?range=${encodeURIComponent(unpaidRangeFilter)}`
        : '';
      const res = await authFetch(`${DASH_URL}/stats${q}`, { signal });
      if (signal.aborted) return;
      if (res.ok) {
        const data = await res.json();
        if (!signal.aborted) setStats(data);
      } else {
        setStatsError('Failed to load stats');
      }
    } catch {
      if (!signal.aborted) setStatsError('Network error while loading stats');
    } finally {
      if (!signal.aborted) setStatsLoaded(true);
    }
  }, [authFetch, DASH_URL, unpaidMonthFilter, unpaidRangeFilter, beginRequest]);

  const fetchOrders = useCallback(async () => {
    clearTimeout(searchDebounceRef.current);
    const signal = beginRequest('orders');
    setOrdersLoading(true);
    setOrdersError(null);
    try {
      const q = activeTab === 'orders' && search ? `&search=${encodeURIComponent(search)}` : '';
      const res = await authFetch(`${DASH_URL}/orders?limit=50${q}`, { signal });
      if (signal.aborted) return;
      if (res.ok) {
        const d = await res.json();
        if (!signal.aborted) setOrders(d.orders || []);
      } else {
        setOrdersError('Failed to load orders');
      }
    } catch {
      if (!signal.aborted) setOrdersError('Network error while loading orders');
    } finally {
      if (!signal.aborted) setOrdersLoading(false);
    }
  }, [authFetch, DASH_URL, activeTab, search, beginRequest]);

  const fetchPayments = useCallback(async () => {
    const signal = beginRequest('payments');
    setPaymentsLoading(true);
    setPaymentsError(null);
    try {
      const q = batchRangeFilter && batchRangeFilter !== 'all' ? `&range=${encodeURIComponent(batchRangeFilter)}` : '';
      const res = await authFetch(`${DASH_URL}/payments?limit=50${q}`, { signal });
      if (signal.aborted) return;
      if (res.ok) {
        const d = await res.json();
        if (!signal.aborted) {
          setPayments(d.payments || []);
          setBatches(d.batches || []);
        }
      } else {
        setPaymentsError('Failed to load payments');
      }
    } catch {
      if (!signal.aborted) setPaymentsError('Network error while loading payments');
    } finally {
      if (!signal.aborted) setPaymentsLoading(false);
    }
  }, [authFetch, DASH_URL, batchRangeFilter, beginRequest]);

  useEffect(() => {
    if (user) fetchStats();
  }, [user, fetchStats]);

  useEffect(() => {
    if (!user) return;
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;

    if (activeTab === 'orders' || activeTab === 'dashboard' || activeTab === 'completed-orders') {
      if (searchChanged && activeTab === 'orders') {
        const controllers = abortRefs.current;
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = setTimeout(() => {
          fetchOrders();
        }, 300);
        return () => {
          clearTimeout(searchDebounceRef.current);
          controllers.orders?.abort();
        };
      }
      fetchOrders();
    }
    if (activeTab === 'payments') {
      fetchPayments();
    }
  }, [user, activeTab, search, fetchOrders, fetchPayments]);

  const fetchNoticeRef = useRef(fetchNotice);
  fetchNoticeRef.current = fetchNotice;
  const fetchOrdersRef = useRef(fetchOrders);
  fetchOrdersRef.current = fetchOrders;
  const fetchStatsRef = useRef(fetchStats);
  fetchStatsRef.current = fetchStats;

  // Refresh notice, stats, and orders on window focus with 15s throttle
  useEffect(() => {
    if (!user) return;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 15000) return;
      lastFocusRefreshRef.current = now;
      fetchNoticeRef.current?.();
      fetchStatsRef.current?.();
      fetchOrdersRef.current?.();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [user]);

  const openStatementModal = useCallback(async (apiUrl, fallbackPath) => {
    try {
      const res = await authFetch(apiUrl);
      if (res.ok) {
        setStatementModal(await res.json());
        return;
      }
    } catch {}
    openInvoiceWindow(fallbackPath);
  }, [authFetch]);

  const handleLogout = () => setConfirmLogout(true);

  const renderErrorBanner = (message, onRetry) => (
    <div className="m-error-banner" role="alert">
      <span>{message}</span>
      <TwentyFirstIconButton
        icon={Icons.refresh ? Icons.refresh(16) : null}
        title="Retry"
        ariaLabel="Retry"
        onClick={onRetry}
        size="lg"
        variant="secondary"
      />
    </div>
  );

  /* ============================================================
     OVERVIEW TAB
  ============================================================ */
  const renderOverview = () => {
    const today = new Date().toLocaleDateString('en-IN', {
      weekday: 'short', day: 'numeric', month: 'long', year: 'numeric',
    });

    return (
      <div className="m-tab-content">
        {noticeData.enabled && noticeData.messages.length > 0 && (
          <TwentyFirstNoticeBar
            messages={noticeData.messages}
            label={noticeData.isBirthday ? 'Birthday' : 'Notice'}
            className="mb-4"
          />
        )}

        {/* Welcome banner for first-time users */}
        {stats && stats.orders.total === 0 && (
          <DentistWelcomeBanner
            userName={userName}
            onNavigateProfile={() => setActiveTab('profile')}
            onNavigateOrders={() => setActiveTab('orders')}
          />
        )}

        {/* Greeting */}
        <div className="m-overview-greeting">
          <div>
            <h2 className="m-dash-hello">Hello, {formatDoctorName(userName)}</h2>
            <p className="m-dash-date">{today}</p>
          </div>
        </div>

        {/* Stat Cards */}
        {statsError && renderErrorBanner(statsError, fetchStats)}
        {stats ? (
          <DentzyKpiRow
            className="m-stats-row"
            items={[
              {
                key: 'total',
                label: 'Total Orders',
                value: stats.orders.total,
                icon: Icons.orders(22),
                title: 'Total lab orders submitted — tap to view all orders',
                onClick: () => setActiveTab('orders'),
                tags: [
                  { type: 'payment', status: 'pending', label: `${stats.orders.pending} Pending` },
                  { type: 'workflow', status: 'in-progress', label: `${stats.orders.inProgress} Active` },
                ],
              },
              {
                key: 'completed',
                label: 'Completed',
                value: stats.orders.completed,
                tone: 'success',
                icon: Icons.checkCircle(22),
                title: 'Cases that have passed QC and been dispatched — tap to view completed cases',
                onClick: () => setActiveTab('completed-orders'),
                tags: [
                  { type: 'workflow', status: 'completed', label: `${stats.orders.completed} Delivered` },
                ],
              },
            ]}
          />
        ) : !statsError ? (
          <SkeletonGroup>
            <div className="m-stats-row">
              <div className="dz-kpi-card" style={{ padding: '16px' }}>
                <Skeleton width="50%" height="28px" style={{ marginBottom: '10px' }} />
                <Skeleton width="70%" height="12px" style={{ marginBottom: '8px' }} />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <Skeleton width="60px" height="20px" borderRadius="20px" />
                  <Skeleton width="60px" height="20px" borderRadius="20px" />
                </div>
              </div>
              <div className="dz-kpi-card" style={{ padding: '16px' }}>
                <Skeleton width="40%" height="28px" style={{ marginBottom: '10px' }} />
                <Skeleton width="60%" height="12px" style={{ marginBottom: '8px' }} />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <Skeleton width="60px" height="20px" borderRadius="20px" />
                </div>
              </div>
            </div>
          </SkeletonGroup>
        ) : null}

        {/* Pipeline */}
        {!statsLoaded ? (
          <PipelineCardSkeleton />
        ) : stats ? (
          <ProductionPipeline stats={stats} orders={orders} onViewOrders={() => setActiveTab('orders')} />
        ) : null}

        {/* Credit Limit Warning Banner */}
        {(stats?.payments?.totalUnpaid || 0) >= 200000 && (
          <div
            style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: '12px',
              padding: '14px 16px',
              marginTop: '18px',
              marginBottom: '20px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
              color: '#991b1b',
              fontSize: '0.84rem',
              lineHeight: 1.5,
              boxShadow: '0 2px 8px rgba(220, 38, 38, 0.05)',
            }}
            role="alert"
          >
            {Icons.warn(20, 2)}
            <div>
              <strong>Credit limit reached:</strong> Your outstanding balance has crossed the {formatINR(200000)} credit limit. New orders may be held until dues are cleared.{' '}
              <a href="tel:+919503668112" style={{ color: '#7f1d1d', fontWeight: 700, textDecoration: 'underline' }}>Contact lab support</a>
            </div>
          </div>
        )}

        {/* Recent Orders */}
        <div className="m-recent-cases" style={{ marginTop: '20px' }}>
          <div className="m-recent-cases-header">
            <span className="m-section-h" style={{ marginBottom: 0 }}>Recent Orders</span>
            {orders.length > 0 && (
              <button type="button" onClick={() => setActiveTab('orders')} className="m-view-all-btn">View All →</button>
            )}
          </div>
          {ordersError && renderErrorBanner(ordersError, fetchOrders)}
          {ordersLoading && orders.length === 0 ? (
            <RecentOrdersSkeleton rows={5} variant="mobile" />
          ) : orders.length > 0 ? (
            <div className="m-recent-cases-list">
              {orders.slice(0, 5).map((order) => (
                <div
                  key={order.id || order._id || order.caseId}
                  className="m-recent-row"
                  onClick={() => setSelectedOrder(order)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedOrder(order);
                    }
                  }}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 2px' }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="m-recent-row-top">
                      <span className="m-case-mono">{order.caseId}</span>
                      <DentzyStatusPill type="workflow" status={order.status} />
                    </div>
                    <div className="m-recent-row-bottom" style={{ marginTop: '4px' }}>
                      <span className="m-recent-name">{order.patientName}</span>
                      <span className="m-recent-tag">{order.serviceType}{order.toothNumber ? ` #${order.toothNumber}` : ''}</span>
                    </div>
                  </div>
                  <span style={{ color: '#4a7060', marginLeft: '12px', flexShrink: 0 }}>
                    {Icons.chevronRight(15, 2)}
                  </span>
                </div>
              ))}
            </div>
          ) : !ordersError ? (
            <EmptyState
              compact
              variant="orders"
              message="No lab cases logged yet. Send physical slips with pickup staff or share digital scans on WhatsApp."
              action="Request Pickup / WhatsApp Desk"
              onAction={() => window.open('https://wa.me/919503668112', '_blank', 'noopener,noreferrer')}
            />
          ) : null}
        </div>

        {/* Support Bar */}
        <LabSupportBar variant="mobile" id="m-support-bar" />
      </div>
    );
  };

  /* ============================================================
     ORDERS TAB
  ============================================================ */
  const renderOrders = () => {
    const activeCount = orders.filter(isActiveOrder).length;
    const completedCount = orders.filter(isCompletedOrder).length;
    const filteredOrders =
      orderStatusFilter === 'active'
        ? orders.filter(isActiveOrder)
        : orderStatusFilter === 'completed'
          ? orders.filter(isCompletedOrder)
          : orders;

    return (
      <div className="m-tab-content">
        <div className="m-tab-header">
          <h2 className="m-tab-title">Lab Orders</h2>
          <DentzySearchBar
            placeholder="Search patient or case ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch('')}
            onKeyDown={(e) => e.key === 'Enter' && fetchOrders()}
            style={{ minHeight: '44px' }}
          />
          <div className="m-orders-filter-wrap">
            <TwentyFirstSegmentedTabs
              tabs={[
                { key: 'all', label: 'All', count: orders.length },
                { key: 'active', label: 'Active', count: activeCount },
                { key: 'completed', label: 'Completed', count: completedCount },
              ]}
              activeKey={orderStatusFilter}
              onTabChange={setOrderStatusFilter}
              layoutId="dentist-orders-filter-pill"
              aria-label="Filter lab orders by status"
            />
          </div>
        </div>

        {ordersError && renderErrorBanner(ordersError, fetchOrders)}

        {ordersLoading && orders.length === 0 ? (
          <MobileCompactCardSkeleton count={5} />
        ) : orders.length === 0 && !ordersError ? (
          <EmptyState
            variant="orders"
            message="No lab orders found"
            subtext="Cases logged from your clinic slips or WhatsApp scans will appear here."
          />
        ) : filteredOrders.length === 0 && !ordersError ? (
          <EmptyState
            variant="orders"
            message={`No ${orderStatusFilter} orders`}
            subtext="Switch filter tabs above or clear your search to see other cases."
          />
        ) : filteredOrders.length > 0 ? (
          <>
            <div className="m-count-label">{filteredOrders.length} order{filteredOrders.length !== 1 ? 's' : ''}</div>
            <div className="m-cards-list" style={{ gap: '9px' }}>
              {filteredOrders.map((o) => (
                <div
                  key={o.id || o._id || o.caseId}
                  className="m-compact-card"
                  onClick={() => setSelectedOrder(o)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedOrder(o);
                    }
                  }}
                >
                  <div className="m-compact-card__top">
                    <span className="m-order-id">{o.caseId}</span>
                    <DentzyStatusPill type="workflow" status={o.status || 'Pending'} />
                  </div>
                  <div className="m-compact-card__main">
                    <div className="m-compact-card__info">
                      <span className="m-compact-card__title">{o.patientName}</span>
                      <div className="m-compact-card__meta">
                        <span className="m-compact-card__tag">{o.serviceType || 'Standard'}</span>
                        <span>&bull;</span>
                        <span>Due {formatDate(o.dueDate)}</span>
                        <span>&bull;</span>
                        <strong style={{ color: '#1e5038' }}>₹{getOrderPrice(o).toLocaleString('en-IN')}</strong>
                      </div>
                    </div>
                    <span className="m-compact-card__arrow">
                      {Icons.chevronRight(16)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>
    );
  };

  /* ============================================================
     PAYMENTS TAB
  ============================================================ */
  const renderPayments = () => {
    const q = paySearch.trim().toLowerCase();
    const data = q
      ? payments.filter((p) =>
          p?.patientName?.toLowerCase().includes(q) ||
          p?.caseId?.toLowerCase().includes(q) ||
          p?.serviceType?.toLowerCase().includes(q) ||
          p?.referenceNumber?.toLowerCase().includes(q) ||
          p?.paymentMode?.toLowerCase().includes(q)
        )
      : payments;

    const totalUnpaid = stats?.payments?.totalUnpaid || 0;
    const unpaidCount = (stats?.payments?.pending || 0) + (stats?.payments?.overdue || 0);
    const creditLimit = 200000;
    const batchLabel = PAYMENT_RANGE_OPTIONS.find((o) => o.key === batchRangeFilter)?.label || 'All Time';
    const batchTotal = batches.reduce((sum, b) => sum + (Number(b.totalAmount) || 0), 0);

    const modeBadge = (mode) => <DentzyStatusPill type="mode" status={mode} />;

    return (
      <div className="m-tab-content">
        <div className="m-tab-header">
          <h2 className="m-tab-title">Payments</h2>
          <DentzySearchBar
            placeholder="Search patient, case ID, ref #..."
            value={paySearch}
            onChange={(e) => setPaySearch(e.target.value)}
            onClear={() => setPaySearch('')}
            style={{ minHeight: '44px' }}
          />
        </div>

        {/* Mobile Outstanding Bill Card */}
        {statsError && renderErrorBanner(statsError, fetchStats)}
        {!statsLoaded ? (
          <BalanceCardSkeleton variant="mobile" />
        ) : stats ? (
          <BalanceCreditCard
            totalUnpaid={totalUnpaid}
            unpaidCount={unpaidCount}
            creditLimit={creditLimit}
            monthFilter={unpaidMonthFilter}
            onMonthChange={(m) => { setUnpaidMonthFilter(m); if (m) setUnpaidRangeFilter(''); else setUnpaidRangeFilter('all'); }}
            rangeFilter={unpaidRangeFilter}
            onRangeChange={(r) => { setUnpaidRangeFilter(r); setUnpaidMonthFilter(''); }}
            periodUnpaid={stats?.payments?.periodUnpaid ?? null}
            periodUnpaidCount={stats?.payments?.periodUnpaidCount ?? null}
            onDownloadPendingBill={(month, range) => {
              const query = month
                ? `?month=${encodeURIComponent(month)}`
                : (range && range !== 'all' ? `?range=${encodeURIComponent(range)}` : '');
              const fallbackQuery = month
                ? `&month=${encodeURIComponent(month)}`
                : (range && range !== 'all' ? `&range=${encodeURIComponent(range)}` : '');
              openStatementModal(`/api/payments/unpaid-statement${query}`, `/invoice?unpaid=true${fallbackQuery}`);
            }}
            variant="mobile"
          />
        ) : null}

        {/* Consolidated Batch Receipts */}
        {(batches.length > 0 || batchRangeFilter !== 'all') && (
          <div style={{
            background: '#ffffff',
            border: '1px solid #e2ece6',
            borderRadius: '14px',
            padding: '14px',
            marginBottom: '14px',
            boxShadow: '0 1px 3px rgba(26, 48, 40, 0.04)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
              <div>
                <div style={{ fontSize: '0.88rem', fontWeight: 700, color: '#1e2824' }}>
                  Consolidated Batch Receipts
                </div>
                <div style={{ fontSize: '0.76rem', color: '#4a7060', marginTop: '2px' }}>
                  {batches.length} {batches.length === 1 ? 'batch' : 'batches'} in {batchLabel} • {formatINR(batchTotal)}
                </div>
              </div>
              <RangeFilterMenu
                rangeValue={batchRangeFilter}
                onRangeChange={setBatchRangeFilter}
                isMobile={true}
                ariaLabel="Filter consolidated batch receipts"
              />
            </div>
            {batches.length === 0 ? (
              <div style={{ fontSize: '0.8rem', color: '#4a7060', padding: '10px', textAlign: 'center', background: '#f8faf9', borderRadius: '10px' }}>
                No consolidated batch receipts found in {batchLabel}.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {batches.map((bg) => (
                  <div
                    key={bg.batchId}
                    style={{
                      padding: '10px 12px',
                      background: '#f8faf9',
                      border: '1px solid #e2ece6',
                      borderRadius: '10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                      <span style={{ fontFamily: 'var(--dz-font-family)', letterSpacing: '0.04em', fontWeight: 700, fontSize: '0.78rem', color: '#1e5038', background: '#eef6f2', padding: '3px 8px', borderRadius: '6px' }}>
                        {bg.batchId}
                      </span>
                      <strong style={{ fontSize: '0.88rem', color: '#1e2824' }}>
                        ₹{bg.totalAmount.toLocaleString('en-IN')}
                      </strong>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: '#6b7280' }}>
                      {bg.count} {bg.count === 1 ? 'order' : 'orders'}
                      {bg.paymentMode && ` • Mode: ${bg.paymentMode}`}
                      {bg.referenceNumber && ` (Ref: ${bg.referenceNumber})`}
                      {bg.paidAt && ` • ${formatDate(bg.paidAt)}`}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        openStatementModal(
                          `/api/payments/batch/${encodeURIComponent(bg.batchId)}`,
                          `/invoice?batchId=${encodeURIComponent(bg.batchId)}`
                        )
                      }
                      style={{
                        width: '100%',
                        minHeight: '44px',
                        background: '#ffffff',
                        border: '1px solid #c2dcd0',
                        borderRadius: '10px',
                        padding: '8px 12px',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        color: '#1e5038',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      {Icons.orders(14, 2.2)}
                      Download Batch Invoice
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div style={{ background: '#e8f5ee', border: '1px solid #c2dcd0', borderRadius: '10px', padding: '10px 14px', marginBottom: '14px', fontSize: '0.8rem', color: '#1e5038', lineHeight: 1.45 }}>
          <strong>Payment Modes:</strong> Direct UPI (mobile / UPI ID), Cash, or Cheque. Status is updated once verified by lab administration.
        </div>

        {paymentsError && renderErrorBanner(paymentsError, fetchPayments)}

        {paymentsLoading && payments.length === 0 ? (
          <MobileCompactCardSkeleton count={5} />
        ) : payments.length === 0 && !paymentsError ? (
          <EmptyState
            variant="payments"
            message="No payment records found"
            subtext="Payment records will appear here once orders are created."
          />
        ) : data.length === 0 && !paymentsError ? (
          <EmptyState
            variant="search"
            message="No matching payment records"
            subtext="Try adjusting your search query."
          />
        ) : data.length > 0 ? (
          <div className="m-cards-list" style={{ gap: '9px' }}>
            {data.map((p) => (
              <div
                key={p.id || p._id || p.caseId}
                className="m-compact-card"
                onClick={() => setSelectedPayment(p)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedPayment(p);
                  }
                }}
              >
                <div className="m-compact-card__top">
                  <span className="m-order-id">{p.caseId}</span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {p.paymentMode && modeBadge(p.paymentMode)}
                    <DentzyStatusPill type="payment" status={p.paymentStatus || 'Pending'} />
                  </div>
                </div>
                <div className="m-compact-card__main">
                  <div className="m-compact-card__info">
                    <span className="m-compact-card__title">{p.patientName}</span>
                    <div className="m-compact-card__meta">
                      <strong style={{ color: '#1e5038', fontWeight: 700 }}>
                        ₹{getOrderPrice(p).toLocaleString('en-IN')}
                      </strong>
                      <span>&bull;</span>
                      <span className="m-compact-card__tag">{p.serviceType || 'Lab Case'}</span>
                      <span>&bull;</span>
                      <span>{formatDate(p.dueDate || p.createdAt)}</span>
                    </div>
                  </div>
                  <span className="m-compact-card__arrow">
                    {Icons.chevronRight(16)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  /* ============================================================
     TAB ROUTER
  ============================================================ */
  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard': return renderOverview();
      case 'orders':    return renderOrders();
      case 'completed-orders': return (
        <div className="m-tab-content">
          <CompletedOrdersView
            orders={orders}
            loading={ordersLoading}
            onSelectOrder={setSelectedOrder}
            onBack={() => setActiveTab('dashboard')}
            isMobile={true}
          />
        </div>
      );
      case 'payments':  return renderPayments();
      case 'profile':
      case 'settings':
        return (
          <div className="m-tab-content">
            <DentistProfileView
              initialSubView={activeTab === 'settings' ? 'settings' : null}
              resetTick={profileResetTick}
              onLogout={handleLogout}
              isMobile={true}
            />
          </div>
        );
      default:          return renderOverview();
    }
  };

  /* ============================================================
     LAYOUT
  ============================================================ */
  return (
    <div className="m-app-shell">
      <MobileHeader
        title={null}
        onAvatarClick={() => {
          setActiveTab('profile');
          setProfileResetTick((t) => t + 1);
        }}
      />

      <main className="m-dash-main">
        {renderContent()}
      </main>

      {/* -- 21st.dev: Floating Bottom Navigation -- */}
      <TwentyFirstBottomNav
        items={DENTIST_NAV_ITEMS}
        activeKey={activeTab === 'settings' ? 'profile' : activeTab}
        onChange={(key) => {
          setActiveTab(key);
          if (key === 'profile') setProfileResetTick((t) => t + 1);
        }}
        layoutId="dentist-nav-pill"
        ariaLabel="Dentist portal navigation"
      />

      {/* Order Detail Modal */}
      {selectedOrder && (
        <OrderDetailModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          isAdmin={false}
        />
      )}

      {/* Payment Detail Modal */}
      {selectedPayment && (
        <PaymentDetailModal
          payment={selectedPayment}
          onClose={() => setSelectedPayment(null)}
          isAdmin={false}
        />
      )}

      {/* Logout Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmLogout}
        title="Sign Out?"
        message="Are you sure you want to sign out of your Dentzy portal?"
        confirmText="Sign Out"
        cancelText="Cancel"
        type="warning"
        onConfirm={() => {
          setConfirmLogout(false);
          logout();
          router.push('/login');
        }}
        onCancel={() => setConfirmLogout(false)}
      />

      {/* Consolidated Batch / Pending Statement Modal */}
      {statementModal && (
        <PrintableInvoice
          statement={statementModal}
          onClose={() => setStatementModal(null)}
        />
      )}
    </div>
  );
};

export default MobileDashboard;
