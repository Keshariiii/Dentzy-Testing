'use client';
import { useRouter } from 'next/navigation';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAdminAuth } from './AdminAuthContext';
import { useStaffAuth } from '../staff/StaffAuthContext';
import ExecutiveAccountView from './ExecutiveAccountView';
import DentistDetailModal from './DentistDetailModal';
import OrderDetailModal from '../components/OrderDetailModal';
import PaymentDetailModal from '../components/PaymentDetailModal';
import ConfirmDialog from '../components/ConfirmDialog';
import StaffManagementView from './StaffManagementView';
import MaintenanceModeController from './MaintenanceModeController';
import BaseModal from '../components/ui/BaseModal';
import PrintableInvoice from '../components/common/PrintableInvoice';
import useDashboardUrlState from '../hooks/useDashboardUrlState';
import './AdminDashboard.css';
import { formatINR, formatOrderDateTime, formatDoctorName } from '../utils/format';
import { openInvoiceWindow, getAudioContext } from '../utils/appleCompat';
import TwentyFirstNavCard from '../components/ui/twentyfirst-nav-card';
import TwentyFirstIconButton from '../components/ui/twentyfirst-icon-button';
import { DentzyCard, DentzyRowCard, DentzyCaseChip, DentzyStatusPill } from '../components/common/DentzyCard';
import { DentzyDataTable } from '../components/common/DentzyChartTable';
import DentzySearchBar from '../components/common/DentzySearchBar';
import EmptyState from '../components/common/EmptyState';
import PortalNavbar from '../components/common/PortalNavbar';
import PortalSidebar from '../components/common/PortalSidebar';
import NoticeEditorCard, { STAFF_TICKER_MESSAGES } from '../components/common/NoticeEditorCard';
import SubViewHeader from '../components/common/SubViewHeader';
import MonthFilterBar from '../components/common/MonthFilterBar';
import { BatchFloatingBar, BatchPaymentModal, PaymentModeToggle, validateBatchPaymentForm } from '../components/common/BatchSettlementFlow';
import { Skeleton } from '../components/Skeleton';
import { DataTableSkeleton } from '../components/SkeletonBlocks';
const dentzyLogo = '/dentzy-logo-v2.png';

import { Icons as Ico } from '../components/common/DashboardIcons';
import { useToast } from '../context/ToastContext';

const SETTINGS_SUBVIEW_TITLES = {
  notice: 'Dentist Portal Notice Bar',
  'staff-notice': 'Staff Portal Notice Bar',
  maintenance: 'Maintenance Mode Controller',
  account: 'Administrator Account',
};

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'archived', label: 'Archived' },
];

const STATUS_BADGE = {
  pending: { label: 'Pending', cls: 'badge-pending' },
  approved: { label: 'Approved', cls: 'badge-approved' },
  rejected: { label: 'Rejected', cls: 'badge-rejected' },
  archived: { label: 'Archived', cls: 'badge-archived' },
};

const AdminDashboard = () => {
  const router = useRouter();
  const { admin, setAdmin, adminLogout, authFetch, ADMIN_API } = useAdminAuth();
  const { staff, staffLogout, updateStaffState } = useStaffAuth();
  const { showToast } = useToast();

  // Stable ref for authFetch — guaranteed initialized before any callback
  const authFetchRef = useRef(authFetch);
  useEffect(() => { authFetchRef.current = authFetch; }, [authFetch]);

  const [activeTab, setActiveTab] = useState('all');
  const [rawAdminView, setAdminView] = useDashboardUrlState('view', 'dentists'); // 'dentists' | 'staff' | 'settings'
  const [rawDentistSubView, setDentistSubView] = useDashboardUrlState('sub', 'users'); // 'users' | 'orders' | 'payments'

  // Normalize view states so unexpected or legacy query params (e.g. view=users) never cause a blank page
  const adminView = (rawAdminView === 'staff' || rawAdminView === 'settings') ? rawAdminView : 'dentists';
  const dentistSubView = rawAdminView === 'users' ? 'users' : (['orders', 'payments'].includes(rawDentistSubView) ? rawDentistSubView : 'users');

  // Clean up legacy or corrupted query params in URL without polluting history stack
  useEffect(() => {
    if (rawAdminView === 'users') {
      setAdminView('dentists', { replace: true });
      setDentistSubView('users', { replace: true });
    }
  }, [rawAdminView, setAdminView, setDentistSubView]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [users, setUsers] = useState([]);
  const [allOrders, setAllOrders] = useState([]);
  const [stats, setStats] = useState({ total: 0, pending: 0, approved: 0, rejected: 0, archived: 0 });
  const [statsLoaded, setStatsLoaded] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [actionLoading, setActionLoading] = useState(null);
  const [sortOrder, setSortOrder] = useState('desc');
  const [search, setSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');

  const [liveNotifs, setLiveNotifs] = useState([]);
  const [visiblePw, setVisiblePw] = useState(null);
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [confirmConfig, setConfirmConfig] = useState(null);
  // Payments view state
  const [paymentData, setPaymentData] = useState({ summary: null, payments: [] });
  const [loadingPayments, setLoadingPayments] = useState(true);
  const [payFilterStatus, setPayFilterStatus] = useState('all');
  const [payFilterMode, setPayFilterMode] = useState('all');
  const [payFilterMonth, setPayFilterMonth] = useState('all');
  const [paySearch, setPaySearch] = useState('');
  // Record Payment modal state
  const [payModal, setPayModal] = useState(null); // { orderId, caseId, patientName, amount, ... }


  const [payForm, setPayForm] = useState({ mode: 'Cash', referenceNumber: '', amount: '', notes: '' });
  const [payFormError, setPayFormError] = useState('');
  const [payFormSaving, setPayFormSaving] = useState(false);
  // Batch payment state
  const [selectedPaymentIds, setSelectedPaymentIds] = useState([]);
  const [batchPayModalOpen, setBatchPayModalOpen] = useState(false);
  const [batchPayForm, setBatchPayForm] = useState({ mode: 'Cash', referenceNumber: '', notes: '', status: 'Paid' });
  const [batchPaySaving, setBatchPaySaving] = useState(false);
  const [batchPayError, setBatchPayError] = useState('');
  const [batchStatementModal, setBatchStatementModal] = useState(null);
  // Order & Payment detail modals
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedPayment, setSelectedPayment] = useState(null);
  // Drill-down state for dentist-centric views
  const [drillDentistOrders, setDrillDentistOrders] = useState(null);
  const [drillDentistPayments, setDrillDentistPayments] = useState(null);
  const [settingsSubView, setSettingsSubView] = useState(null); // null | 'notice' | 'staff-notice' | 'maintenance' | 'account'
  // Notice bar settings state
  const [noticeEnabled, setNoticeEnabled] = useState(true);
  const [noticeMessages, setNoticeMessages] = useState([
    'Welcome to Dentzy Clinical Lab Portal',
    'Standard turnaround: 5-7 working days  |  Rush: 2-3 working days',
    'New: Zirconia monolithic crowns with multi-shade gradients now available',
    'Submit STL files for faster digital impression processing',
    'Invoices are generated upon case dispatch — check the Payments tab',
    'All cases backed by the Dentzy 5-10 Years Quality Guarantee',
    'Lab support: Mon-Sat, 9 AM to 6 PM IST',
  ]);
  const [noticeNewMsg, setNoticeNewMsg] = useState('');
  const [noticeSaving, setNoticeSaving] = useState(false);
  const [noticeLoaded, setNoticeLoaded] = useState(false);
  // Staff broadcast notice state
  const [staffNoticeEnabled, setStaffNoticeEnabled] = useState(true);
  const [staffNoticeMessages, setStaffNoticeMessages] = useState([
    'Welcome to Dentzy Lab Operations Portal',
    'Ensure all case scans & QC checklists are logged before dispatch',
    'Priority cases marked Urgent must be completed within 24 hours',
    'Standard daily shift handover meeting at 6:00 PM',
    'Lab Support & Rush Desk hotline: +91 9503668112',
  ]);
  const [staffNoticeNewMsg, setStaffNoticeNewMsg] = useState('');
  const [staffNoticeSaving, setStaffNoticeSaving] = useState(false);
  const [staffNoticeLoaded, setStaffNoticeLoaded] = useState(false);
  const [maintenanceBadgeConfig, setMaintenanceBadgeConfig] = useState({ enabled: false, target: 'both' });
  const [settingsLoading, setSettingsLoading] = useState(false);

  const handleMaintenanceConfigChanged = useCallback((updated) => {
    setMaintenanceBadgeConfig(updated);
  }, []);

  const fetchAllSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const [maintRes, noticeRes, staffNoticeRes] = await Promise.allSettled([
        authFetchRef.current(`${ADMIN_API}/settings/maintenance`),
        authFetchRef.current(`${ADMIN_API}/settings/notice`),
        authFetchRef.current(`${ADMIN_API}/settings/staff-notice`),
      ]);

      if (maintRes.status === 'fulfilled' && maintRes.value?.ok) {
        try {
          const d = await maintRes.value.json();
          setMaintenanceBadgeConfig(d);
        } catch {}
      }

      if (noticeRes.status === 'fulfilled' && noticeRes.value?.ok) {
        try {
          const d = await noticeRes.value.json();
          setNoticeEnabled(d.enabled !== false);
          const msgs = Array.isArray(d.messages) ? d.messages : (d.message ? [d.message] : null);
          if (msgs && msgs.length > 0) setNoticeMessages(msgs);
        } catch {}
      }

      if (staffNoticeRes.status === 'fulfilled' && staffNoticeRes.value?.ok) {
        try {
          const d = await staffNoticeRes.value.json();
          setStaffNoticeEnabled(d.enabled !== false);
          const msgs = Array.isArray(d.messages) ? d.messages : (d.message ? [d.message] : null);
          if (msgs && msgs.length > 0) setStaffNoticeMessages(msgs);
        } catch {}
      }
    } catch (err) {
      console.error('Settings fetch error:', err);
    } finally {
      setSettingsLoading(false);
      setNoticeLoaded(true);
      setStaffNoticeLoaded(true);
    }
  }, [ADMIN_API]);

  useEffect(() => {
    fetchAllSettings();
  }, [fetchAllSettings]);

  useEffect(() => {
    if (adminView === 'settings') {
      fetchAllSettings();
    }
  }, [adminView, fetchAllSettings]);
  // Staff view state
  const [staffList, setStaffList] = useState([]);
  const [loadingStaff, setLoadingStaff] = useState(true);
  const [staffSearch, setStaffSearch] = useState('');
  const sseRef = useRef(null);

  const prevAdminViewRef = useRef('dentists');

  useEffect(() => {
    if (adminView !== 'settings') {
      prevAdminViewRef.current = adminView;
    }
  }, [adminView]);

  /* ── Date string ───────────────────────────────────────────────────────── */
  const todayStr = new Date().toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });

  /* ── Notification sound ────────────────────────────────────────────────── */
  const playNotifSound = useCallback(() => {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
    } catch { /* audio blocked */ }
  }, []);

  const fetchAllOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/orders?limit=200&sort=createdAt&order=desc`);
      if (res.ok) { const d = await res.json(); setAllOrders(d.orders || []); }
    } catch { } finally {
      setLoadingOrders(false);
    }
  }, [ADMIN_API]);

  const fetchPayments = useCallback(async () => {
    setLoadingPayments(true);
    try {
      const params = new URLSearchParams({ limit: '200' });
      const res = await authFetchRef.current(`${ADMIN_API}/payments?${params}`);
      if (res.ok) { const d = await res.json(); setPaymentData(d); }
    } catch { } finally {
      setLoadingPayments(false);
    }
  }, [ADMIN_API]);

  /* ── Notice bar fetch ───────────────────────────────────────────────── */
  const fetchNotice = useCallback(async () => {
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/settings/notice`);
      if (res && res.ok) {
        const d = await res.json();
        setNoticeEnabled(d.enabled !== false);
        const msgs = Array.isArray(d.messages) ? d.messages : (d.message ? [d.message] : null);
        if (msgs && msgs.length > 0) setNoticeMessages(msgs);
      }
    } catch { } finally {
      setNoticeLoaded(true);
    }
  }, [ADMIN_API]);

  const handleNoticeSave = useCallback(async () => {
    setNoticeSaving(true);
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/settings/notice`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: noticeEnabled, messages: noticeMessages }),
      });
      if (res && res.ok) {
        showToast('Notice bar updated.', 'success');
      } else {
        const err = await res?.json?.().catch(() => ({})) || {};
        showToast(err.message || 'Failed to save.', 'error');
      }
    } catch {
      showToast('Failed to save notice.', 'error');
    } finally {
      setNoticeSaving(false);
    }
  }, [ADMIN_API, noticeEnabled, noticeMessages, showToast]);

  /* -- Staff notice bar fetch + save ------------------------------------- */
  const fetchStaffNotice = useCallback(async () => {
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/settings/staff-notice`);
      if (res && res.ok) {
        const d = await res.json();
        setStaffNoticeEnabled(d.enabled !== false);
        const msgs = Array.isArray(d.messages) ? d.messages : (d.message ? [d.message] : null);
        if (msgs && msgs.length > 0) setStaffNoticeMessages(msgs);
      }
    } catch {} finally {
      setStaffNoticeLoaded(true);
    }
  }, [ADMIN_API]);

  const handleStaffNoticeSave = useCallback(async () => {
    setStaffNoticeSaving(true);
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/settings/staff-notice`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: staffNoticeEnabled, messages: staffNoticeMessages }),
      });
      if (res && res.ok) {
        showToast('Staff notice bar updated.', 'success');
      } else {
        const err = await res?.json?.().catch(() => ({})) || {};
        showToast(err.message || 'Failed to save staff notice.', 'error');
      }
    } catch {
      showToast('Failed to save staff notice.', 'error');
    } finally {
      setStaffNoticeSaving(false);
    }
  }, [ADMIN_API, staffNoticeEnabled, staffNoticeMessages, showToast]);
  const fetchStats = useCallback(async () => {
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/stats`);
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch { } finally {
      setStatsLoaded(true);
    }
  }, [ADMIN_API]);

  const fetchUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const statusParam = activeTab === 'all' ? '' : `status=${activeTab}&`;
      const res = await authFetchRef.current(`${ADMIN_API}/users?${statusParam}sort=createdAt&order=${sortOrder}`);
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users || []);
      }
    } catch { } finally {
      setLoadingUsers(false);
    }
  }, [ADMIN_API, activeTab, sortOrder]);

  const fetchStaff = useCallback(async () => {
    setLoadingStaff(true);
    try {
      const res = await authFetchRef.current(`${ADMIN_API}/staff`);
      if (res.ok) { const d = await res.json(); setStaffList(d.staff || []); }
    } catch {} finally {
      setLoadingStaff(false);
    }
  }, [ADMIN_API]);

  // Fire once when admin is confirmed (uses primitive string, not object reference)
  useEffect(() => {
    if (!admin?.username) return;
    fetchStats();
    fetchUsers();
    fetchAllOrders();
    fetchPayments();
    fetchStaff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin?.username]);

  // Re-fetch staff when view switches to staff
  useEffect(() => {
    if (!admin?.username || adminView !== 'staff') return;
    fetchStaff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminView]);

  // Re-fetch when tab or sort changes
  useEffect(() => {
    if (!admin?.username) return;
    fetchUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, sortOrder]);

  // Refs for SSE callbacks
  const fetchUsersRef = useRef(fetchUsers);
  fetchUsersRef.current = fetchUsers;
  const fetchStatsRef = useRef(fetchStats);
  fetchStatsRef.current = fetchStats;
  const fetchAllOrdersRef = useRef(fetchAllOrders);
  fetchAllOrdersRef.current = fetchAllOrders;
  const fetchPaymentsRef = useRef(fetchPayments);
  fetchPaymentsRef.current = fetchPayments;
  const playNotifSoundRef = useRef(playNotifSound);
  playNotifSoundRef.current = playNotifSound;

  // Refresh admin data on window focus
  useEffect(() => {
    if (!admin?.username) return;
    const onFocus = () => {
      fetchUsersRef.current?.();
      fetchStatsRef.current?.();
      fetchAllOrdersRef.current?.();
      fetchPaymentsRef.current?.();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [admin?.username]);

  const handleApprove = async (userId, userName) => {
    setConfirmConfig({
      title: 'Approve Dentist',
      message: `Are you sure you want to approve "${formatDoctorName(userName, 'this dentist')}"?`,
      type: 'primary',
      confirmText: 'Approve',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        setActionLoading(userId + '_approve');
        try {
          const res = await authFetch(`${ADMIN_API}/users/${userId}/approve`, { method: 'PATCH' });
          const data = await res.json();
          if (res.ok) { showToast('User approved successfully.'); fetchUsers(); fetchStats(); }
          else showToast(data.message || 'Failed to approve', 'error');
        } catch { showToast('Network error', 'error'); }
        setActionLoading(null);
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null)
    });
  };

  const handleReject = async (userId, userName) => {
    setConfirmConfig({
      title: 'Reject Dentist',
      message: `Are you sure you want to reject "${formatDoctorName(userName, 'this dentist')}"?`,
      type: 'warning',
      confirmText: 'Reject',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        setActionLoading(userId + '_reject');
        try {
          const res = await authFetch(`${ADMIN_API}/users/${userId}/reject`, {
            method: 'PATCH',
            body: JSON.stringify({ note: 'Rejected by admin' }),
          });
          const data = await res.json();
          if (res.ok) { showToast('User rejected.'); fetchUsers(); fetchStats(); }
          else showToast(data.message || 'Failed to reject', 'error');
        } catch { showToast('Network error', 'error'); }
        setActionLoading(null);
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null)
    });
  };

  const handleDelete = async (userId, userName) => {
    setConfirmConfig({
      title: 'Delete Dentist',
      message: `Are you sure you want to delete "${formatDoctorName(userName, 'this dentist')}"? This action cannot be undone.`,
      type: 'danger',
      confirmText: 'Delete',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        setActionLoading(userId + '_delete');
        try {
          const res = await authFetch(`${ADMIN_API}/users/${userId}`, { method: 'DELETE' });
          const data = await res.json();
          if (res.ok) {
            showToast('User deleted.');
            fetchUsers();
            fetchStats();
            fetchAllOrders();
            fetchPayments();
          } else {
            showToast(data.message || 'Failed to delete', 'error');
          }
        } catch { showToast('Network error', 'error'); }
        setActionLoading(null);
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null)
    });
  };

  const handleRestore = async (userId, userName) => {
    setConfirmConfig({
      title: 'Re-Approve Archived Dentist',
      message: `Are you sure you want to re-approve "${formatDoctorName(userName, 'this dentist')}"? Their account will be restored and they will need to use "Forgot Password" to set a new password.`,
      type: 'primary',
      confirmText: 'Re-Approve',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        setActionLoading(userId + '_restore');
        try {
          const res = await authFetch(`${ADMIN_API}/users/${userId}/restore`, { method: 'PATCH' });
          const data = await res.json();
          if (res.ok) { showToast(data.message || 'Dentist re-approved successfully.'); fetchUsers(); fetchStats(); }
          else showToast(data.message || 'Failed to re-approve', 'error');
        } catch { showToast('Network error', 'error'); }
        setActionLoading(null);
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null)
    });
  };

  const handleLogout = () => { adminLogout(); router.push('/login?role=admin'); };

  const openRecordPayment = (order) => {
    setPayModal(order);
    setPayForm({ mode: 'Cash', referenceNumber: '', amount: order.paymentAmount || order.amount || '', notes: '' });
    setPayFormError('');
    setPayFormSaving(false);
  };

  const handleRecordPayment = async () => {
    setPayFormError('');
    const validationError = validateBatchPaymentForm(payForm);
    if (validationError) {
      setPayFormError(validationError);
      return;
    }
    setPayFormSaving(true);
    try {
      const body = {
        status: 'Paid',
        paymentMode: payForm.mode,
        referenceNumber: payForm.referenceNumber || '',
        notes: payForm.notes || '',
      };
      if (payForm.amount !== '' && !isNaN(Number(payForm.amount))) body.amount = Number(payForm.amount);
      const res = await authFetch(`${ADMIN_API}/orders/${payModal._id}/payment`, {
        method: 'PATCH', body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Payment recorded.');
        setPayModal(null);
        fetchAllOrders();
        fetchPaymentsRef.current?.();
      } else {
        setPayFormError(data.message || 'Failed to record payment.');
      }
    } catch { setPayFormError('Network error.'); }
    setPayFormSaving(false);
  };

  const handleRevertPayment = async (orderId) => {
    setActionLoading(orderId + '_payment');
    try {
      const res = await authFetch(`${ADMIN_API}/orders/${orderId}/payment`, {
        method: 'PATCH', body: JSON.stringify({ status: 'Pending' }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Payment reverted to Pending.');
        fetchAllOrders();
        fetchPaymentsRef.current?.();
      } else showToast(data.message || 'Failed', 'error');
    } catch { showToast('Network error', 'error'); }
    setActionLoading(null);
  };

  const togglePaymentSelect = (id) => {
    setSelectedPaymentIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPayments = (paymentsList) => {
    const targetIds = (paymentsList || filteredPaymentsForDrill).map(p => p._id);
    const allAreSelected = targetIds.length > 0 && targetIds.every(id => selectedPaymentIds.includes(id));
    if (allAreSelected) {
      // Unselect ONLY these visible targetIds, keeping selections from other months intact
      setSelectedPaymentIds(prev => prev.filter(id => !targetIds.includes(id)));
    } else {
      // Add visible targetIds to selectedPaymentIds without resetting previous selections
      setSelectedPaymentIds(prev => Array.from(new Set([...prev, ...targetIds])));
    }
  };

  const handleSelectMonthOrders = () => {
    const currentMonthOrders = filteredPaymentsForDrill.map(p => p._id);
    setSelectedPaymentIds(prev => Array.from(new Set([...prev, ...currentMonthOrders])));
  };

  const handleBatchRecordPayment = async () => {
    setBatchPayError('');
    const validationError = validateBatchPaymentForm(batchPayForm);
    if (validationError) {
      setBatchPayError(validationError);
      return;
    }
    setBatchPaySaving(true);
    try {
      const body = {
        paymentIds: selectedPaymentIds,
        status: batchPayForm.status,
        paymentMode: batchPayForm.status === 'Paid' ? batchPayForm.mode : '',
        referenceNumber: batchPayForm.status === 'Paid' ? (batchPayForm.referenceNumber || '') : '',
        notes: batchPayForm.notes || '',
      };
      const res = await authFetch(`${ADMIN_API}/payments/batch`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || `Updated ${selectedPaymentIds.length} payments.`);
        setSelectedPaymentIds([]);
        setBatchPayModalOpen(false);
        fetchAllOrders();
        fetchPaymentsRef.current?.();

        if (body.status === 'Paid' && data.batchId) {
          try {
            const stmtRes = await authFetch(`/api/payments/batch/${data.batchId}`);
            if (stmtRes.ok) {
              const stmtData = await stmtRes.json();
              setBatchStatementModal(stmtData);
            }
          } catch {}
        }
      } else {
        setBatchPayError(data.message || 'Failed to update payments.');
      }
    } catch {
      setBatchPayError('Network error.');
    }
    setBatchPaySaving(false);
  };

  const handleSendReminder = async (orderId) => {
    setActionLoading(orderId + '_remind');
    try {
      const res = await authFetch(`${ADMIN_API}/orders/${orderId}/remind-payment`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) showToast(data.message || 'Reminder sent.');
      else showToast(data.message || 'Failed', 'error');
    } catch { showToast('Network error', 'error'); }
    setActionLoading(null);
  };

  const handleDeleteOrder = async (orderId) => {
    try {
      const res = await authFetch(`${ADMIN_API}/orders/${orderId}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        showToast('Order deleted successfully.');
        fetchAllOrders();
        fetchPayments();
      } else {
        showToast(data.message || 'Failed to delete order.', 'error');
      }
    } catch {
      showToast('Network error.', 'error');
    }
  };

  const handleDeletePayment = async (paymentId) => {
    try {
      const res = await authFetch(`${ADMIN_API}/payments/${paymentId}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        showToast('Payment record deleted successfully.');
        fetchPayments();
        fetchAllOrders();
      } else {
        showToast(data.message || 'Failed to delete payment.', 'error');
      }
    } catch {
      showToast('Network error.', 'error');
    }
  };

  const handleUpdatePaymentAmount = async (payment, newAmount) => {
    const id = payment._id || payment.id || payment.caseId;
    const res = await authFetch(`${ADMIN_API}/payments/${id}/amount`, {
      method: 'PATCH',
      body: JSON.stringify({ amount: newAmount }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast(data.message || `Amount updated to ₹${newAmount.toLocaleString('en-IN')}.`);
      fetchPayments();
      fetchAllOrders();
      setSelectedPayment(prev => prev ? { ...prev, amount: newAmount } : null);
      setSelectedOrder(prev => prev ? { ...prev, amount: newAmount } : null);
    } else {
      throw new Error(data.message || 'Failed to update payment amount.');
    }
  };

  const filteredUsers = (users || []).filter(u => {
    const isArch =
      u?.isArchived ||
      u?.status === 'archived' ||
      u?.email?.includes('@dentzy.invalid') ||
      u?.adminNote?.startsWith('ACCOUNT_ARCHIVED') ||
      u?.adminNote?.startsWith('ACCOUNT_CLOSED');
    if (activeTab === 'archived' ? !isArch : isArch) return false;
    const q = (search || '').trim().toLowerCase();
    return (
      (u?.name || '').toLowerCase().includes(q) ||
      (u?.email || '').toLowerCase().includes(q) ||
      (u?.clinicName || '').toLowerCase().includes(q)
    );
  });

  // ponytail: group orders/payments by dentist client-side
  const dentistOrderGroups = React.useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    const map = {};
    (allOrders || []).forEach(o => {
      const id = o.owner?._id || o.ownerId || 'unknown';
      if (!map[id]) map[id] = { _id: id, name: o.owner?.name || o.dentistName || 'Unknown', clinicName: o.owner?.clinicName || '', orders: [] };
      map[id].orders.push(o);
    });
    return Object.values(map)
      .filter(g => !q ||
        g.name.toLowerCase().includes(q) ||
        g.clinicName.toLowerCase().includes(q) ||
        g.orders.some(o =>
          (o.patientName || '').toLowerCase().includes(q) ||
          (o.caseId || '').toLowerCase().includes(q) ||
          (o.serviceType || '').toLowerCase().includes(q)
        )
      )
      .sort((a, b) => b.orders.length - a.orders.length);
  }, [allOrders, orderSearch]);

  const dentistPaymentGroups = React.useMemo(() => {
    const q = paySearch.trim().toLowerCase();
    const map = {};
    (paymentData.payments || []).forEach(p => {
      const id = p.ownerId || p.owner?._id || 'unknown';
      if (!map[id]) map[id] = { _id: id, name: p.owner?.name || 'Unknown', clinicName: p.owner?.clinicName || '', payments: [], totalBilled: 0, totalCollected: 0, totalPending: 0 };
      map[id].payments.push(p);
      map[id].totalBilled += (p.amount || 0);
      if (p.paymentStatus === 'Paid') map[id].totalCollected += (p.amount || 0);
      else map[id].totalPending += (p.amount || 0);
    });
    return Object.values(map)
      .filter(g => !q ||
        g.name.toLowerCase().includes(q) ||
        g.clinicName.toLowerCase().includes(q) ||
        g.payments.some(p =>
          (p.patientName || '').toLowerCase().includes(q) ||
          (p.caseId || '').toLowerCase().includes(q) ||
          (p.serviceType || '').toLowerCase().includes(q) ||
          (p.referenceNumber || '').toLowerCase().includes(q) ||
          (p.paymentMode || '').toLowerCase().includes(q)
        )
      )
      .sort((a, b) => b.totalBilled - a.totalBilled);
  }, [paymentData.payments, paySearch]);

  const dentistMetricsMap = React.useMemo(() => {
    const map = {};
    (allOrders || []).forEach(o => {
      const id = o.owner?._id || o.ownerId;
      if (!id) return;
      if (!map[id]) map[id] = { totalOrders: 0, activeOrders: 0, unpaidAmount: 0 };
      if (o.status !== 'Cancelled') {
        map[id].totalOrders += 1;
        if (o.status === 'Pending' || o.status === 'In Progress') map[id].activeOrders += 1;
        if ((o.paymentStatus || 'Pending') !== 'Paid') {
          map[id].unpaidAmount += Number(o.paymentAmount || o.amount || 0);
        }
      }
    });
    return map;
  }, [allOrders]);

  const filteredOrdersForDrill = React.useMemo(() => {
    if (!drillDentistOrders) return [];
    const q = orderSearch.trim().toLowerCase();
    return (allOrders || []).filter(o => {
      if ((o.owner?._id || o.ownerId) !== drillDentistOrders._id) return false;
      if (!q) return true;
      return (
        (o.patientName || '').toLowerCase().includes(q) ||
        (o.caseId || '').toLowerCase().includes(q) ||
        (o.serviceType || '').toLowerCase().includes(q)
      );
    });
  }, [allOrders, drillDentistOrders, orderSearch]);

  const filteredPaymentsForDrill = React.useMemo(() => {
    if (!drillDentistPayments) return [];
    const q = paySearch.trim().toLowerCase();
    return (paymentData.payments || []).filter(p => {
      const id = p.ownerId || p.owner?._id;
      if (id !== drillDentistPayments._id) return false;
      if (payFilterStatus !== 'all' && p.paymentStatus !== payFilterStatus) return false;
      if (payFilterMode !== 'all' && p.paymentMode !== payFilterMode) return false;
      if (payFilterMonth !== 'all') {
        const pDate = p.createdAt || p.invoiceDate || '';
        const pMonth = pDate.slice(0, 7);
        if (pMonth && pMonth !== payFilterMonth) return false;
      }
      if (q) {
        return (
          (p.patientName || '').toLowerCase().includes(q) ||
          (p.caseId || '').toLowerCase().includes(q) ||
          (p.serviceType || '').toLowerCase().includes(q) ||
          (p.referenceNumber || '').toLowerCase().includes(q) ||
          (p.paymentMode || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [paymentData.payments, drillDentistPayments, payFilterStatus, payFilterMode, payFilterMonth, paySearch]);

  const adminName = admin?.username || 'Admin';
  const initials = (adminName || 'AD').slice(0, 2).toUpperCase();
  const adminUser = {
    name: adminName,
    role: 'Admin',
    isLive: true,
    designationBadge: (admin?.isExecutiveStaff || admin?.designation) ? (admin?.designation || 'CEO') : null,
    avatar: initials,
    onProfileClick: () => {
      setAdminView('settings');
      fetchStatsRef.current?.();
      fetchPaymentsRef.current?.();
    },
    title: 'Admin Profile Settings',
  };

  /* ═══════════════════════════════════════════════════════════════════════
     RENDER
  ═══════════════════════════════════════════════════════════════════════ */
  return (
    <div className="ad-layout">
      {/* Unified Top Navbar */}
      <PortalNavbar
        onToggleSidebar={() => setSidebarOpen(v => !v)}
        sidebarOpen={sidebarOpen}
        onLogoClick={() => {
          setAdminView('settings');
          fetchStatsRef.current?.();
          fetchPaymentsRef.current?.();
        }}
        badges={
          maintenanceBadgeConfig?.enabled && (
            <button
              type="button"
              onClick={() => {
                setAdminView('settings');
                setSettingsSubView('maintenance');
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                background: '#fee2e2',
                border: '1px solid #fca5a5',
                color: '#991b1b',
                padding: '6px 14px',
                borderRadius: '9999px',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(220, 38, 38, 0.15)',
                margin: '0 12px',
                whiteSpace: 'nowrap',
              }}
              title="Click to manage maintenance mode"
            >
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: '#dc2626',
                  animation: 'dzPulseDot 1.5s infinite ease-in-out',
                  display: 'inline-block',
                }}
              />
              <span>
                Maintenance Active:{' '}
                {maintenanceBadgeConfig?.target === 'both'
                  ? 'Dentists & Staff'
                  : maintenanceBadgeConfig?.target === 'dentists'
                  ? 'Dentists Only'
                  : 'Staff Only'}
              </span>
            </button>
          )
        }
        user={adminUser}
      />

      {/* ── BODY ──────────────────────────────────────────────────────────── */}
      <div className="ad-body">
        {/* Unified Sidebar */}
        <PortalSidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          user={adminUser}
          items={[
            {
              key: 'dentists',
              label: 'Dentist',
              icon: () => Ico.grid(16),
              onClick: () => setAdminView('dentists'),
            },
            {
              key: 'staff',
              label: 'Staff',
              icon: () => Ico.usersS ? Ico.usersS(16) : Ico.grid(16),
              onClick: () => { setAdminView('staff'); fetchStaff(); },
            },
            {
              key: 'settings',
              label: 'Settings',
              icon: () => Ico.settings(16),
              onClick: () => {
                setAdminView('settings');
                setSettingsSubView(null);
              },
            },
          ]}
          activeKey={adminView}
          onLogout={handleLogout}
          logoutId="admin-logout-btn"
        />

        {/* ── MAIN (mirrors ud-main) ───────────────────────────────────────── */}
        <main className="ad-main">
          <div className="ad-content-inner">





            {/* Live notification banners */}
            {liveNotifs.length > 0 && (
              <div className="ad-live-notifs">
                {liveNotifs.map(notif => (
                  <div key={notif.id} className="ad-live-notif">
                    <div className="ad-live-notif-icon">{Ico.bell(16)}</div>
                    <div className="ad-live-notif-body">
                      <strong>New Registration Request</strong>
                      <span>{notif.name} &lt;{notif.email}&gt; is awaiting your approval.</span>
                    </div>
                    <button className="ad-live-notif-close"
                      onClick={() => setLiveNotifs(prev => prev.filter(n => n.id !== notif.id))}
                    >
                      {Ico.x(12)}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* ── Dentist Sub-Nav ─────────────────────────────── */}
            {adminView === 'dentists' && (
              <div style={{ display: 'flex', gap: '8px', padding: '12px 0', marginBottom: '16px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {[
                    { key: 'users', label: 'Dentists' },
                    { key: 'orders', label: 'Lab Orders' },
                    { key: 'payments', label: 'Payments' },
                  ].map(sub => (
                    <button key={sub.key}
                      onClick={() => {
                        setDentistSubView(sub.key);
                        if (sub.key === 'orders') fetchAllOrders();
                        if (sub.key === 'payments') fetchPaymentsRef.current?.();
                      }}
                      style={{
                        padding: '8px 16px', borderRadius: '8px', border: 'none', cursor: 'pointer',
                        background: dentistSubView === sub.key ? '#1e5038' : '#f0f7f3',
                        color: dentistSubView === sub.key ? '#fff' : '#4a7060',
                        fontWeight: 600, fontSize: '0.82rem', transition: 'all 0.2s ease',
                      }}>
                      {sub.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {adminView === 'dentists' && dentistSubView === 'payments' ? (
              /* ── Payments View ────────────────────────────────────────── */
              <div>
                <SubViewHeader
                  title={drillDentistPayments ? formatDoctorName(drillDentistPayments.name) : 'Payments & Billing'}
                  subtitle={drillDentistPayments?.clinicName || undefined}
                  onBack={() => {
                    if (drillDentistPayments) {
                      setDrillDentistPayments(null);
                      setPayFilterStatus('all');
                      setPayFilterMode('all');
                      setPayFilterMonth('all');
                      setPaySearch('');
                    } else {
                      setDentistSubView('users');
                      setPaySearch('');
                    }
                  }}
                  backLabel={drillDentistPayments ? 'Back to All Payments' : 'Back to Dentists'}
                  rightAction={
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <label htmlFor="ad-pay-dentist-filter" style={{ fontSize: '0.8rem', fontWeight: 600, color: '#4a7060' }}>
                        Dentist:
                      </label>
                      <select
                        id="ad-pay-dentist-filter"
                        value={drillDentistPayments ? (drillDentistPayments._id || drillDentistPayments.id) : 'all'}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'all') {
                            setDrillDentistPayments(null);
                            setPaySearch('');
                          } else {
                            const q = paySearch.trim().toLowerCase();
                            if (q && !(paymentData.payments || []).some(p =>
                              (p.ownerId || p.owner?._id) === val && (
                                (p.patientName || '').toLowerCase().includes(q) ||
                                (p.caseId || '').toLowerCase().includes(q) ||
                                (p.serviceType || '').toLowerCase().includes(q) ||
                                (p.referenceNumber || '').toLowerCase().includes(q) ||
                                (p.paymentMode || '').toLowerCase().includes(q)
                              )
                            )) {
                              setPaySearch('');
                            }
                            const found = users.find(u => (u._id || u.id) === val) || dentistPaymentGroups.find(d => (d._id || d.id) === val);
                            if (found) setDrillDentistPayments(found);
                          }
                          setSelectedPaymentIds([]);
                        }}
                        style={{
                          border: '1px solid #c2dcd0',
                          borderRadius: '8px',
                          padding: '5px 10px',
                          fontSize: '0.82rem',
                          color: '#1a3028',
                          background: '#fff',
                          cursor: 'pointer',
                        }}
                      >
                        <option value="all">All Dentists</option>
                        {users.filter(u => u.status === 'approved').map(u => (
                          <option key={u._id || u.id} value={u._id || u.id}>
                            {formatDoctorName(u.name)} {u.clinicName ? `(${u.clinicName})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  }
                />

                <div style={{ marginBottom: '12px', maxWidth: '340px' }}>
                  <DentzySearchBar
                    placeholder={drillDentistPayments ? 'Search patient, case ID, ref #...' : 'Search dentist, clinic, case ID...'}
                    value={paySearch}
                    onChange={(e) => setPaySearch(e.target.value)}
                    onClear={() => setPaySearch('')}
                  />
                </div>

                {drillDentistPayments && (
                  <div className="ad-pay-filters" style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
                    <div className="ad-pay-filter-group">
                      {['all', 'Paid', 'Pending'].map(s => (
                        <button key={s} className={`ad-pay-filter-btn ${payFilterStatus === s ? 'active' : ''}`} onClick={() => setPayFilterStatus(s)}>
                          {s === 'all' ? 'All' : s}
                        </button>
                      ))}
                    </div>

                    <MonthFilterBar
                      id="ad-month-picker"
                      value={payFilterMonth}
                      onChange={setPayFilterMonth}
                      clearValue="all"
                      isMobile={false}
                      extraActions={
                        <>
                          {payFilterMonth !== 'all' && (
                            <button
                              type="button"
                              onClick={handleSelectMonthOrders}
                              style={{
                                background: '#e8f2ec',
                                border: '1px solid #78937E',
                                borderRadius: '6px',
                                padding: '4px 10px',
                                fontSize: '0.78rem',
                                color: '#1e5038',
                                cursor: 'pointer',
                                fontWeight: 700,
                                minHeight: '36px',
                              }}
                              title="Add all orders from this month to payment selection"
                            >
                              + Select {payFilterMonth} Orders ({filteredPaymentsForDrill.length})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const pendingIds = filteredPaymentsForDrill.filter(p => p.paymentStatus !== 'Paid').map(p => p._id);
                              setSelectedPaymentIds(prev => Array.from(new Set([...prev, ...pendingIds])));
                            }}
                            style={{
                              background: '#fef3c7',
                              border: '1px solid #f59e0b',
                              borderRadius: '6px',
                              padding: '4px 10px',
                              fontSize: '0.78rem',
                              color: '#92400e',
                              cursor: 'pointer',
                              fontWeight: 700,
                              minHeight: '36px',
                            }}
                            title="Select all pending orders for batch payment"
                          >
                            Select All Pending ({filteredPaymentsForDrill.filter(p => p.paymentStatus !== 'Paid').length})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const dentistId = drillDentistPayments._id || drillDentistPayments.id;
                              const url = `/invoice?unpaid=true&dentistId=${encodeURIComponent(dentistId)}${payFilterMonth !== 'all' ? `&month=${encodeURIComponent(payFilterMonth)}` : ''}`;
                              openInvoiceWindow(url);
                            }}
                            style={{
                              background: '#1e5038',
                              color: '#fff',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '4px 10px',
                              fontSize: '0.78rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              minHeight: '36px',
                            }}
                            title="Download official statement of outstanding dues"
                          >
                            {Ico.download(13)}
                            Download Pending Bill
                          </button>
                        </>
                      }
                    />

                    {selectedPaymentIds.length > 0 && (
                      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1e5038' }}>
                          {selectedPaymentIds.length} orders selected
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedPaymentIds([])}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#c53030',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          Clear Selection
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="ad-content">
                  {loadingPayments ? (
                    drillDentistPayments ? (
                      <DataTableSkeleton
                        kpiCount={3}
                        headers={['Case ID', 'Patient', 'Amount', 'Payment', 'Mode & Ref', 'Actions']}
                        rows={6}
                        selectable
                      />
                    ) : (
                      <div className="ad-loading"><div className="ad-skeleton-list">{[1, 2, 3].map(i => <div key={i} className="ad-skeleton-card" />)}</div></div>
                    )
                  ) : drillDentistPayments ? (
                    /* Drill-down: single dentist's payment table */
                    filteredPaymentsForDrill.length === 0 ? (
                      <EmptyState variant="payments" message={paySearch.trim() ? 'No matching payments found.' : 'No payment records found.'} />
                    ) : (
                      <div>
                        <DentzyDataTable
                          kpiItems={[
                            { label: 'Total Cases', value: filteredPaymentsForDrill.length },
                            { label: 'Total Billed', value: formatINR(filteredPaymentsForDrill.reduce((s, p) => s + (Number(p.amount) || 0), 0)) },
                            { label: 'Outstanding Balance', value: formatINR(filteredPaymentsForDrill.filter(p => p.paymentStatus !== 'Paid').reduce((s, p) => s + (Number(p.amount) || 0), 0)), valueColor: '#92400e' },
                          ]}
                          selectable={true}
                          selectedIds={selectedPaymentIds}
                          onToggleSelect={(id) => togglePaymentSelect(id)}
                          onToggleSelectAll={() => toggleSelectAllPayments(filteredPaymentsForDrill)}
                          data={filteredPaymentsForDrill}
                          onRowClick={(p) => setSelectedPayment(p)}
                          columns={[
                            { key: 'caseId', header: 'Case ID', render: (p) => <DentzyCaseChip caseId={p.caseId} /> },
                            { key: 'patientName', header: 'Patient', render: (p) => <strong>{p.patientName}</strong> },
                            { key: 'amount', header: 'Amount', render: (p) => <span style={{ fontWeight: 700 }}>{formatINR(p.amount || 0)}</span> },
                            { key: 'paymentStatus', header: 'Payment', render: (p) => <DentzyStatusPill status={p.paymentStatus || 'Pending'} type="payment" /> },
                            {
                              key: 'modeRef',
                              header: 'Mode & Ref',
                              render: (p) =>
                                p.paymentStatus === 'Paid' && p.paymentMode ? (
                                  <span style={{ fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                    <DentzyStatusPill type="mode" status={p.paymentMode} />
                                    {p.referenceNumber && <span style={{ color: '#708c80' }}>Ref: {p.referenceNumber}</span>}
                                  </span>
                                ) : (
                                  <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>—</span>
                                ),
                            },
                            {
                              key: 'actions',
                              header: 'Actions',
                              render: (p) => (
                                <div onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                                  {p.paymentStatus === 'Paid' ? (
                                    <TwentyFirstIconButton
                                      icon={Ico.history(14)}
                                      title="Mark Pending"
                                      ariaLabel="Mark Pending"
                                      onClick={() => handleRevertPayment(p._id)}
                                      disabled={actionLoading === p._id + '_payment'}
                                      size="sm"
                                      variant="secondary"
                                    />
                                  ) : (
                                    <TwentyFirstIconButton
                                      icon={Ico.creditCard(14)}
                                      title="Record Payment"
                                      ariaLabel="Record Payment"
                                      onClick={() => openRecordPayment(p)}
                                      size="sm"
                                      variant="success"
                                    />
                                  )}
                                  {p.paymentStatus !== 'Paid' && (
                                    <TwentyFirstIconButton
                                      icon={Ico.bell(14)}
                                      title="Send Payment Reminder"
                                      ariaLabel="Send Payment Reminder"
                                      onClick={() => handleSendReminder(p._id)}
                                      disabled={actionLoading === p._id + '_remind'}
                                      size="sm"
                                      variant="soft"
                                    />
                                  )}
                                </div>
                              ),
                            },
                          ]}
                          footer={
                            <BatchFloatingBar
                              count={selectedPaymentIds.length}
                              totalAmount={paymentData.payments
                                .filter((p) => selectedPaymentIds.includes(p._id))
                                .reduce((s, p) => s + (Number(p.amount) || 0), 0)}
                              onDeselect={() => setSelectedPaymentIds([])}
                              onSettle={() => {
                                setBatchPayForm({ mode: 'Cash', referenceNumber: '', notes: '', status: 'Paid' });
                                setBatchPayError('');
                                setBatchPayModalOpen(true);
                              }}
                              settleLabel={`Settle Payment for ${selectedPaymentIds.length} ${selectedPaymentIds.length === 1 ? 'Order' : 'Orders'}`}
                              variant="sticky"
                              isMobile={false}
                              style={{ margin: '16px' }}
                            />
                          }
                        />
                      </div>
                    )
                  ) : (
                    /* Dentist cards overview for payments */
                    dentistPaymentGroups.length === 0 ? (
                      <EmptyState variant="payments" message={paySearch.trim() ? 'No matching payments found.' : 'No payment records found.'} />
                    ) : (
                      <div className="ad-user-list">
                        {dentistPaymentGroups.map(d => {
                          const unpaid = d.payments.filter(p => p.paymentStatus !== 'Paid').length;
                          return (
                            <DentzyRowCard
                              key={d._id}
                              title={formatDoctorName(d.name, 'Unknown')}
                              subtitle={d.clinicName}
                              onClick={() => {
                                const q = paySearch.trim().toLowerCase();
                                if (q && !d.payments.some(p =>
                                  (p.patientName || '').toLowerCase().includes(q) ||
                                  (p.caseId || '').toLowerCase().includes(q) ||
                                  (p.serviceType || '').toLowerCase().includes(q) ||
                                  (p.referenceNumber || '').toLowerCase().includes(q) ||
                                  (p.paymentMode || '').toLowerCase().includes(q)
                                )) {
                                  setPaySearch('');
                                }
                                setDrillDentistPayments(d);
                              }}
                              rightPills={
                                <>
                                  <DentzyStatusPill type="clinic" label={`Billed ${formatINR(d.totalBilled)}`} />
                                  <DentzyStatusPill status="Paid" label={`Collected ${formatINR(d.totalCollected)}`} type="payment" />
                                  {d.totalPending > 0 && <DentzyStatusPill status="Pending" label={`Pending ${formatINR(d.totalPending)}`} type="payment" />}
                                  {unpaid > 0 && <DentzyStatusPill status="Cancelled" label={`${unpaid} Unpaid`} type="workflow" />}
                                  <DentzyStatusPill label={`${d.payments.length} Cases ›`} type="orders" />
                                </>
                              }
                            />
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              </div>
            ) : adminView === 'dentists' && dentistSubView === 'orders' ? (
              /* ── Lab Orders View ───────────────────────────────────────── */
              <div>
                <SubViewHeader
                  title={drillDentistOrders ? formatDoctorName(drillDentistOrders.name) : 'Lab Orders'}
                  subtitle={drillDentistOrders?.clinicName || undefined}
                  onBack={() => {
                    if (drillDentistOrders) {
                      setDrillDentistOrders(null);
                      setOrderSearch('');
                    } else {
                      setDentistSubView('users');
                      setOrderSearch('');
                    }
                  }}
                  backLabel={drillDentistOrders ? 'Back to All Lab Orders' : 'Back to Dentists'}
                />
                <div style={{ marginBottom: '12px', maxWidth: '340px' }}>
                  <DentzySearchBar
                    placeholder={drillDentistOrders ? 'Search patient, case ID, service...' : 'Search dentist, clinic, case ID...'}
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    onClear={() => setOrderSearch('')}
                  />
                </div>
                <div className="ad-content">
                  {loadingOrders ? (
                    drillDentistOrders ? (
                      <DataTableSkeleton
                        kpiCount={3}
                        headers={['Patient', 'Case ID', 'Service', 'Status', 'Payment', 'Amount', 'Created']}
                        rows={6}
                      />
                    ) : (
                      <div className="ad-loading"><div className="ad-skeleton-list">{[1, 2, 3].map(i => <div key={i} className="ad-skeleton-card" />)}</div></div>
                    )
                  ) : drillDentistOrders ? (
                    /* Drill-down: single dentist's orders table */
                    filteredOrdersForDrill.length === 0 ? (
                      <EmptyState variant="orders" message={orderSearch.trim() ? 'No matching orders found.' : 'No orders for this dentist.'} />
                    ) : (
                      <DentzyDataTable
                        kpiItems={[
                          { label: 'Total Cases', value: filteredOrdersForDrill.length },
                          { label: 'Total Billed', value: formatINR(filteredOrdersForDrill.reduce((s, o) => s + (Number(o.paymentAmount || o.amount) || 0), 0)) },
                          {
                            label: 'Outstanding Balance',
                            value: formatINR(
                              filteredOrdersForDrill
                                .filter((o) => (o.paymentStatus || 'Pending') !== 'Paid' && o.status !== 'Cancelled')
                                .reduce((s, o) => s + (Number(o.paymentAmount || o.amount) || 0), 0)
                            ),
                            valueColor: '#92400e',
                          },
                        ]}
                        data={filteredOrdersForDrill}
                        onRowClick={(o) => setSelectedOrder(o)}
                        columns={[
                          { key: 'patientName', header: 'Patient', render: (o) => <strong>{o.patientName}</strong> },
                          { key: 'caseId', header: 'Case ID', render: (o) => <DentzyCaseChip caseId={o.caseId} /> },
                          { key: 'serviceType', header: 'Service' },
                          { key: 'status', header: 'Status', render: (o) => <DentzyStatusPill status={o.status} type="workflow" /> },
                          { key: 'paymentStatus', header: 'Payment', render: (o) => <DentzyStatusPill status={o.paymentStatus || 'Pending'} type="payment" /> },
                          { key: 'amount', header: 'Amount', render: (o) => <span style={{ fontWeight: 700 }}>{formatINR(o.paymentAmount || o.amount || 0)}</span> },
                          { key: 'createdAt', header: 'Created', render: (o) => <span style={{ color: '#64748b', fontSize: '0.78rem' }}>{formatOrderDateTime(o.createdAt)}</span> },
                        ]}
                      />
                    )
                  ) : (
                    /* Dentist cards overview */
                    dentistOrderGroups.length === 0 ? (
                      <EmptyState variant="orders" message={orderSearch.trim() ? 'No matching lab orders found.' : 'No lab orders found.'} />
                    ) : (
                      <div className="ad-user-list">
                        {dentistOrderGroups.map((d) => {
                          const inProgress = d.orders.filter((o) => o.status === 'In Progress').length;
                          const pending = d.orders.filter((o) => o.status === 'Pending').length;
                          const completed = d.orders.filter((o) => o.status === 'Completed').length;
                          return (
                            <DentzyRowCard
                              key={d._id}
                              title={formatDoctorName(d.name, 'Unknown')}
                              subtitle={d.clinicName}
                              onClick={() => {
                                const q = orderSearch.trim().toLowerCase();
                                if (q && (
                                  (d.name || '').toLowerCase().includes(q) ||
                                  (d.clinicName || '').toLowerCase().includes(q) ||
                                  !d.orders.some(o =>
                                    (o.patientName || '').toLowerCase().includes(q) ||
                                    (o.caseId || '').toLowerCase().includes(q) ||
                                    (o.serviceType || '').toLowerCase().includes(q)
                                  )
                                )) {
                                  setOrderSearch('');
                                }
                                setDrillDentistOrders(d);
                              }}
                              rightPills={
                                <>
                                  {inProgress > 0 && <DentzyStatusPill status="In Progress" label={`${inProgress} In Progress`} type="workflow" />}
                                  {pending > 0 && <DentzyStatusPill status="Pending" label={`${pending} Pending`} type="workflow" />}
                                  {completed > 0 && <DentzyStatusPill status="Completed" label={`${completed} Completed`} type="workflow" />}
                                  <DentzyStatusPill label={`${d.orders.length} Orders ›`} type="orders" />
                                </>
                              }
                            />
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              </div>
            ) : adminView === 'dentists' ? (
              /* ── User Management View ────────────────────────────────── */
              <div>
                <div style={{ marginBottom: '12px', maxWidth: '340px' }}>
                  <DentzySearchBar
                    placeholder="Search dentists by name, clinic, email..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onClear={() => setSearch('')}
                  />
                </div>

                {/* Tabs + sort — mirrors ud-tab-header / ud-controls */}
                <div className="ad-controls">
                  <div className="ad-tabs">
                    {TABS.map(tab => (
                      <button key={tab.key}
                        className={`ad-tab ${activeTab === tab.key ? 'ad-tab-active' : ''}`}
                        onClick={() => setActiveTab(tab.key)}
                      >
                        {tab.label}
                        {tab.key !== 'all' && (
                          !statsLoaded ? (
                            <span className="ad-tab-count">
                              <Skeleton width="16px" height="12px" borderRadius="4px" style={{ display: 'inline-block' }} />
                            </span>
                          ) : (
                            <span className="ad-tab-count">{stats[tab.key] || 0}</span>
                          )
                        )}
                      </button>
                    ))}
                  </div>

                  <div className="ad-controls-right">
                    <div className="ad-sort">
                      <span>Sort:</span>
                      <select value={sortOrder} onChange={e => setSortOrder(e.target.value)} className="ad-sort-select">
                        <option value="desc">Newest First</option>
                        <option value="asc">Oldest First</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="ad-divider" />

                {/* User list */}
                <div className="ad-content">
                  {loadingUsers ? (
                    <div className="ad-loading">
                      <div className="ad-skeleton-list">
                        {[1, 2, 3, 4].map(i => <div key={i} className="ad-skeleton-card" />)}
                      </div>
                    </div>
                  ) : filteredUsers.length === 0 ? (
                    <EmptyState
                      variant="dentists"
                      message={`No ${activeTab === 'all' ? '' : activeTab + ' '}users found.`}
                    />
                  ) : (
                    <div className="ad-user-list">
                      {filteredUsers.map((user) => {
                        const uId = user._id || user.id;
                        const isArchived = user.status === 'archived' || Boolean(user.isArchived);
                        const m = dentistMetricsMap[uId] || { totalOrders: 0, activeOrders: 0, unpaidAmount: 0 };
                        const statusLabel = isArchived
                          ? (user.archiveReason || 'Archived')
                          : (user.status ? user.status.charAt(0).toUpperCase() + user.status.slice(1) : 'Pending');

                        return (
                          <DentzyRowCard
                            key={uId}
                            title={formatDoctorName(user?.name, 'Unnamed Dentist')}
                            avatarMuted={isArchived}
                            badge={<DentzyStatusPill status={isArchived ? 'archived' : user.status} label={statusLabel} type="account" />}
                            subtitle={`${user?.email || '—'}${user?.phone ? ` · ${user.phone}` : ''}`}
                            dateIcon={Ico.clock(12)}
                            dateText={formatOrderDateTime(user?.createdAt)}
                            onClick={() => setSelectedUserId(uId)}
                            rightPills={
                              <>
                                {user?.clinicName && <DentzyStatusPill label={user.clinicName} type="clinic" />}
                                {m.activeOrders > 0 && <DentzyStatusPill status="In Progress" label={`${m.activeOrders} Active`} type="workflow" />}
                                {m.unpaidAmount > 0 && <DentzyStatusPill status="Pending" label={`Due ${formatINR(m.unpaidAmount)}`} type="payment" />}
                                <DentzyStatusPill label={`${m.totalOrders} ${m.totalOrders === 1 ? 'Order' : 'Orders'} ›`} type="orders" />
                              </>
                            }
                            actions={
                              !isArchived && (user.status === 'pending' || user.status === 'rejected') ? (
                                <>
                                  <TwentyFirstIconButton
                                    icon={Ico.check(14)}
                                    title="Approve Dentist"
                                    ariaLabel="Approve Dentist"
                                    onClick={() => handleApprove(uId, user.name)}
                                    size="sm"
                                    variant="success"
                                  />
                                  {user.status === 'pending' && (
                                    <TwentyFirstIconButton
                                      icon={Ico.x(14)}
                                      title="Reject Dentist"
                                      ariaLabel="Reject Dentist"
                                      onClick={() => handleReject(uId, user.name)}
                                      size="sm"
                                      variant="danger"
                                    />
                                  )}
                                  <TwentyFirstIconButton
                                    icon={Ico.trash(14)}
                                    title="Delete Dentist"
                                    ariaLabel="Delete Dentist"
                                    onClick={() => handleDelete(uId, user.name)}
                                    size="sm"
                                    variant="danger"
                                  />
                                </>
                              ) : isArchived ? (
                                <TwentyFirstIconButton
                                  icon={Ico.refresh(14)}
                                  title="Re-Approve Dentist"
                                  ariaLabel="Re-Approve Dentist"
                                  onClick={() => handleRestore(uId, user.name)}
                                  size="sm"
                                  variant="primary"
                                />
                              ) : null
                            }
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

              </div>
            ) : adminView === 'staff' ? (
              /* ── Staff Management View ─────────────────────────────── */
              <StaffManagementView
                authFetch={authFetch}
                ADMIN_API={ADMIN_API}
                showToast={showToast}
                staffList={staffList}
                loadingStaff={loadingStaff}
                staffSearch={staffSearch}
                setStaffSearch={setStaffSearch}
                fetchStaff={fetchStaff}
                setStaffList={setStaffList}
                Ico={Ico}
                setConfirmConfig={setConfirmConfig}
              />
            ) : adminView === 'settings' ? (
              /* ── Settings View (Sub-view Architecture) ───────────────── */
              <div style={{ padding: '28px 20px', maxWidth: '860px', margin: '0 auto', width: '100%' }}>

                {/* Sub-view Landing Grid (when settingsSubView === null) */}
                {!settingsSubView ? (
                  <>
                    <SubViewHeader
                      title="Settings & Analytics"
                      subtitle="Select a portal management card below to configure options or view analytics."
                      onBack={() => setAdminView(prevAdminViewRef.current || 'dentists')}
                      backLabel="Back to Dashboard"
                      style={{ marginBottom: '24px' }}
                    />

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '16px' }}>
                      <TwentyFirstNavCard
                        label="Dentist Portal Notice Bar"
                        desc="Manage scrolling announcements visible to all dentists"
                        icon={Ico.bell ? Ico.bell(22) : Ico.grid(22)}
                        onClick={() => {
                          setSettingsSubView('notice');
                          if (!noticeLoaded) fetchNotice();
                        }}
                      />
                      <TwentyFirstNavCard
                        label="Staff Portal Notice Bar"
                        desc="Send a lab-wide announcement banner to all logged-in staff members"
                        icon={Ico.bell ? Ico.bell(22) : Ico.settings(22)}
                        onClick={() => { setSettingsSubView('staff-notice'); if (!staffNoticeLoaded) fetchStaffNotice(); }}
                      />
                      <TwentyFirstNavCard
                        label="Maintenance Mode Controller"
                        desc="Control portal downtime with audience targeting, custom messages, and live checks"
                        icon={Ico.shield ? Ico.shield(22) : Ico.lock(22)}
                        onClick={() => setSettingsSubView('maintenance')}
                      />
                      <TwentyFirstNavCard
                        label="Administrator Account"
                        desc="View active session, security options, and account logout"
                        icon={Ico.user ? Ico.user(22) : Ico.settings(22)}
                        onClick={() => setSettingsSubView('account')}
                      />
                    </div>
                  </>
                ) : (
                  /* Sub-Page Content Views */
                  <div>
                    {/* Common Sub-Page Header with Back Button */}
                    <SubViewHeader
                      title={SETTINGS_SUBVIEW_TITLES[settingsSubView] || ''}
                      subtitle="Settings & Analytics / Sub-view"
                      onBack={() => setSettingsSubView(null)}
                      backLabel="Back to Settings"
                      style={{ marginBottom: '24px' }}
                    />

                    {/* Sub-Page 1: Notice Bar Manager */}
                    {settingsSubView === 'notice' && (
                      <NoticeEditorCard
                        toggleLabel="Show Notice Bar to Dentists"
                        toggleDescription="When disabled, the announcement ticker is hidden across all dentist dashboards"
                        enabled={noticeEnabled}
                        onToggle={setNoticeEnabled}
                        messages={noticeMessages}
                        onChange={setNoticeMessages}
                        newMessage={noticeNewMsg}
                        onNewMessageChange={setNoticeNewMsg}
                        onSave={handleNoticeSave}
                        saving={noticeSaving}
                        loaded={noticeLoaded}
                        placeholder="Type a new announcement message..."
                      />
                    )}

                    {/* Sub-Page: Staff Notice Alert Broadcast */}
                    {settingsSubView === 'staff-notice' && (
                      <NoticeEditorCard
                        toggleLabel="Show Notice Bar to Staff"
                        toggleDescription="When disabled, the announcement ticker is hidden across all staff dashboards"
                        enabled={staffNoticeEnabled}
                        onToggle={setStaffNoticeEnabled}
                        messages={staffNoticeMessages}
                        onChange={setStaffNoticeMessages}
                        newMessage={staffNoticeNewMsg}
                        onNewMessageChange={setStaffNoticeNewMsg}
                        onSave={handleStaffNoticeSave}
                        saving={staffNoticeSaving}
                        loaded={staffNoticeLoaded}
                        defaultMessages={STAFF_TICKER_MESSAGES}
                        placeholder="Type a new staff announcement message..."
                      />
                    )}
                    {/* Sub-Page: Maintenance Mode Controller */}
                    {settingsSubView === 'maintenance' && (
                      <MaintenanceModeController
                        ADMIN_API={ADMIN_API}
                        authFetch={authFetchRef.current}
                        showToast={showToast}
                        onConfigChanged={handleMaintenanceConfigChanged}
                      />
                    )}

                    {/* Sub-Page 4: Administrator Account */}
                    {settingsSubView === 'account' && (
                      (admin?.isExecutiveStaff || staff) ? (
                        <ExecutiveAccountView
                          admin={admin}
                          staff={staff}
                          authFetch={authFetch}
                          staffLogout={staffLogout}
                          adminLogout={adminLogout}
                          router={router}
                          showToast={showToast}
                          updateStaffState={updateStaffState}
                          setAdmin={setAdmin}
                        />
                      ) : (
                      <DentzyCard style={{ padding: '24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '20px', flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#1a3028' }}>Administrator Account</div>
                          <div style={{ fontSize: '0.85rem', color: '#6b8a7a', marginTop: '4px' }}>Logged in as <strong style={{ color: '#1e5038' }}>{admin?.username || 'admin'}</strong></div>
                        </div>
                        <button
                          type="button"
                          onClick={handleLogout}
                          style={{
                            background: '#fff5f5',
                            color: '#dc2626',
                            border: '1px solid #fecaca',
                            borderRadius: '10px',
                            padding: '9px 18px',
                            cursor: 'pointer',
                            fontWeight: 600,
                            fontSize: '0.86rem',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            boxShadow: '0 1px 2px rgba(220, 38, 38, 0.05)',
                            transition: 'all 0.15s ease',
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = '#fee2e2';
                            e.currentTarget.style.borderColor = '#f87171';
                            e.currentTarget.style.color = '#b91c1c';
                            e.currentTarget.style.transform = 'translateY(-1px)';
                            e.currentTarget.style.boxShadow = '0 3px 8px rgba(220, 38, 38, 0.12)';
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = '#fff5f5';
                            e.currentTarget.style.borderColor = '#fecaca';
                            e.currentTarget.style.color = '#dc2626';
                            e.currentTarget.style.transform = 'none';
                            e.currentTarget.style.boxShadow = '0 1px 2px rgba(220, 38, 38, 0.05)';
                          }}
                        >
                          {Ico.logout(16)} Logout
                        </button>
                      </DentzyCard>
                      )
                    )}

                  </div>
                )}
              </div>
            ) : null}

          </div>{/* /ad-content-inner */}
        </main>

      </div>{/* /ad-body */}



      {/* Dentist Detail Modal */}
      {selectedUserId && (
        <DentistDetailModal
          userId={selectedUserId}
          users={users}
          onSelectDentist={(id) => setSelectedUserId(id)}
          onClose={() => setSelectedUserId(null)}
          onDeleteUser={() => {
            fetchUsers();
            fetchStats();
            fetchAllOrders();
            fetchPayments();
            if (drillDentistOrders?._id === selectedUserId) {
              setDrillDentistOrders(null);
              setOrderSearch('');
            }
          }}
        />
      )}

      {/* Order Detail Modal */}
      {selectedOrder && (
        <OrderDetailModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          isAdmin={true}
          onDelete={handleDeleteOrder}
          onUpdateAmount={handleUpdatePaymentAmount}
        />
      )}

      {/* Payment Detail Modal */}
      {selectedPayment && (
        <PaymentDetailModal
          payment={selectedPayment}
          onClose={() => setSelectedPayment(null)}
          isAdmin={true}
          onDelete={handleDeletePayment}
          onRecordPayment={openRecordPayment}
          onUpdateAmount={handleUpdatePaymentAmount}
        />
      )}

      {/* Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!confirmConfig}
        {...confirmConfig}
      />

      {/* ── Record Payment Modal ──────────────────────────────────────── */}
      <BaseModal
        isOpen={Boolean(payModal)}
        onClose={() => setPayModal(null)}
        title="Record Payment"
        subtitle={payModal ? `${payModal.caseId} · ${payModal.patientName || ''}${payModal.owner?.name ? ` (${formatDoctorName(payModal.owner.name)})` : ''}` : undefined}
        footer={
          <div className="ad-pay-modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
            <button className="ad-pay-btn-cancel" onClick={() => setPayModal(null)}>Cancel</button>
            <button className="ad-pay-btn-confirm" onClick={handleRecordPayment} disabled={payFormSaving}>
              {payFormSaving ? 'Saving…' : 'Confirm Payment'}
            </button>
          </div>
        }
        maxWidth="max-w-md"
        id="ad-pay-modal"
      >
        {payModal && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0' }}>
            <div className="ad-pay-modal-meta">
              <span><strong>Case:</strong> {payModal.caseId}</span>
              <span><strong>Patient:</strong> {payModal.patientName}</span>
              {payModal.owner?.name && <span><strong>Dentist:</strong> {formatDoctorName(payModal.owner.name)}</span>}
            </div>

            {/* Mode toggle */}
            <PaymentModeToggle
              value={payForm.mode}
              modes={['Cash', 'Cheque', 'UPI']}
              onChange={(m) => {
                setPayForm(f => ({ ...f, mode: m, referenceNumber: '' }));
                setPayFormError('');
              }}
            />

            {/* Amount */}
            <div className="ad-pay-form-group">
              <label>Amount (₹)</label>
              <input type="number" min="0" placeholder="e.g. 5000" value={payForm.amount}
                onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))} />
            </div>

            {/* Conditional reference field */}
            {payForm.mode === 'Cheque' && (
              <div className="ad-pay-form-group">
                <label>Cheque Number *</label>
                <input type="text" placeholder="e.g. CHQ-650124" value={payForm.referenceNumber}
                  onChange={e => setPayForm(f => ({ ...f, referenceNumber: e.target.value }))} />
              </div>
            )}
            {payForm.mode === 'UPI' && (
              <div className="ad-pay-form-group">
                <label>UPI Transaction ID / UTR *</label>
                <input type="text" placeholder="e.g. 428190382910" value={payForm.referenceNumber}
                  onChange={e => setPayForm(f => ({ ...f, referenceNumber: e.target.value }))} />
              </div>
            )}
            {payForm.mode === 'Cash' && (
              <div className="ad-pay-form-group">
                <label>Notes (optional)</label>
                <input type="text" placeholder="e.g. Received by reception" value={payForm.notes}
                  onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))} />
              </div>
            )}

            {payFormError && <div className="ad-pay-form-error">{payFormError}</div>}
          </div>
        )}
      </BaseModal>

      {/* ── Record Batch Payment Modal ─────────────────────────────────── */}
      <BatchPaymentModal
        isOpen={batchPayModalOpen}
        onClose={() => setBatchPayModalOpen(false)}
        selectedCount={selectedPaymentIds.length}
        totalAmount={paymentData.payments
          .filter((p) => selectedPaymentIds.includes(p._id))
          .reduce((s, p) => s + (Number(p.amount) || 0), 0)}
        dentistName={drillDentistPayments?.name || ''}
        clinicName={drillDentistPayments?.clinicName || ''}
        form={batchPayForm}
        onFormChange={setBatchPayForm}
        onConfirm={handleBatchRecordPayment}
        saving={batchPaySaving}
        error={batchPayError}
        onClearError={() => setBatchPayError('')}
        id="ad-batch-pay-modal"
      />

      {/* Consolidated Batch Invoice Statement Modal */}
      {batchStatementModal && (
        <PrintableInvoice
          statement={batchStatementModal}
          onClose={() => setBatchStatementModal(null)}
        />
      )}
    </div>
  );
};

export default AdminDashboard;
