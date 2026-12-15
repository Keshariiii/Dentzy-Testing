'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useStaffAuth } from '../StaffAuthContext';
import { useToast } from '../../context/ToastContext';
import { Icons as Ico } from '../../components/common/DashboardIcons';
import { TwentyFirstBottomNav } from '../../components/ui/twentyfirst-bottom-nav';
import StaffNoticeBar from '../../components/common/StaffNoticeBar';
import StaffSettingsView from './StaffSettingsView';
import { Skeleton } from '../../components/Skeleton';
import { StaffRowSkeleton } from '../../components/SkeletonBlocks';
import { DentzyRowCard, DentzyCaseChip, DentzyStatusPill } from '../../components/common/DentzyCard';
import DentzySearchBar from '../../components/common/DentzySearchBar';
import PortalNavbar from '../../components/common/PortalNavbar';
import PortalSidebar from '../../components/common/PortalSidebar';
import MobileHeader from '../../components/mobile/MobileHeader';
import OrderDetailModal from '../../components/OrderDetailModal';
import ConfirmDialog from '../../components/ConfirmDialog';
import useIsMobile from '../../hooks/useIsMobile';
import useDashboardUrlState from '../../hooks/useDashboardUrlState';
import { parseTeeth } from '../../utils/teeth';
import { formatDate, formatDoctorName } from '../../utils/format';
import '../StaffDashboard.css';

/**
 * ProductionStaffView — Lean technician task engine shared across all 6 production designations:
 * Acrylic, Ceramic, CAD/CAM, Milling, Sintering, 3D Printing.
 *
 * @param {object} props
 * @param {string} props.departmentName - e.g. "Ceramic", "Acrylic", "CAD/CAM"
 * @param {string} props.title - e.g. "Ceramic Section", "Acrylic Section"
 */
export default function ProductionStaffView({ departmentName = 'Production', title }) {
  const displayTitle = title || `${departmentName} Section`;
  const { authFetch, STAFF_API, staff, staffLogout } = useStaffAuth();
  const { showToast } = useToast();
  const isMobile = useIsMobile();

  const apiBase = STAFF_API || '/api/staff';

  // ── Views: 'pending-tasks' | 'all-tasks' | 'profile' (URL synced) ────────
  const [rawActiveView, setActiveView] = useDashboardUrlState('tab', 'pending-tasks');
  const activeView = ['pending-tasks', 'all-tasks', 'profile'].includes(rawActiveView) ? rawActiveView : 'pending-tasks';
  const [profileResetTick, setProfileResetTick] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // ── Task lists, Loading & Error States ───────────────────────────────────
  const [pendingTasks, setPendingTasks] = useState([]);
  const [allTasks, setAllTasks] = useState([]);
  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingAll, setLoadingAll] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [allFetchError, setAllFetchError] = useState('');
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [qcConfirmOrder, setQcConfirmOrder] = useState(null);

  // ── Search & Filter State ────────────────────────────────────────────────
  const [pendingSearch, setPendingSearch] = useState('');
  const [urgencyOnly, setUrgencyOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('all');

  // ── Fetch Pending Tasks (GET /api/staff/orders?taskView=pending) ─────────
  const fetchPendingTasks = useCallback(async () => {
    setLoadingPending(true);
    setFetchError('');
    try {
      const res = await authFetch(`${apiBase}/orders?taskView=pending`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const orders = Array.isArray(data.orders) ? data.orders : [];
        setPendingTasks(orders);
      } else {
        setFetchError(data.message || 'Failed to load pending technician tasks.');
      }
    } catch {
      setFetchError('Network error while loading pending technician tasks.');
    } finally {
      setLoadingPending(false);
    }
  }, [authFetch, apiBase]);

  // ── Fetch All Tasks (GET /api/staff/orders?taskView=all) ───────────────────
  const fetchAllTasks = useCallback(async () => {
    setLoadingAll(true);
    setAllFetchError('');
    try {
      const res = await authFetch(`${apiBase}/orders?taskView=all`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const orders = Array.isArray(data.orders) ? data.orders : [];
        setAllTasks(orders);
      } else {
        setAllFetchError(data.message || 'Failed to load department tasks.');
      }
    } catch {
      setAllFetchError('Network error while loading department tasks.');
    } finally {
      setLoadingAll(false);
    }
  }, [authFetch, apiBase]);

  // Initial load
  useEffect(() => {
    fetchPendingTasks();
  }, [fetchPendingTasks]);

  // Load all tasks when navigating to 'all-tasks'
  useEffect(() => {
    if (activeView === 'all-tasks') {
      fetchAllTasks();
    }
  }, [activeView, fetchAllTasks]);

  // Live pending count
  const pendingCount = pendingTasks.length;

  // ── Advance Stage Handler ────────────────────────────────────────────────
  const handleStageUpdate = async (orderId, targetStage) => {
    if (updatingOrderId) return;
    setUpdatingOrderId(orderId);

    try {
      const res = await authFetch(`${apiBase}/orders/${orderId}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({ stage: targetStage }),
      });
      const data = await res.json();

      if (res.ok) {
        if (targetStage === 'qc') {
          showToast(data.message || 'Stage advanced to QC. Delivery task auto-queued.', 'success');
        } else {
          showToast(data.message || `Stage updated to "${targetStage}".`, 'success');
        }

        // Optimistically update local states
        setPendingTasks((prev) =>
          targetStage === 'qc' || targetStage === 'completed'
            ? prev.filter((o) => (o.id || o._id) !== orderId)
            : prev.map((o) => ((o.id || o._id) === orderId ? { ...o, stage: targetStage } : o))
        );

        setAllTasks((prev) =>
          prev.map((o) => ((o.id || o._id) === orderId ? { ...o, stage: targetStage } : o))
        );

        // Background refetch for full DB synchronization
        fetchPendingTasks();
        if (activeView === 'all-tasks') fetchAllTasks();
      } else {
        showToast(data.message || 'Failed to update stage.', 'error');
      }
    } catch {
      showToast('Network error while updating stage.', 'error');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  // ── Filtered Pending Tasks ───────────────────────────────────────────────
  const urgentPendingCount = useMemo(
    () => pendingTasks.filter((o) => ['urgent', 'rush', 'high'].includes((o.priority || 'normal').toLowerCase())).length,
    [pendingTasks]
  );

  const filteredPendingTasks = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    return pendingTasks.filter((order) => {
      if (urgencyOnly && !['urgent', 'rush', 'high'].includes((order.priority || 'normal').toLowerCase())) {
        return false;
      }
      if (!q) return true;
      const caseId = (order.caseId || '').toLowerCase();
      const patient = (order.patientName || '').toLowerCase();
      const dentist = (order.dentistName || order.owner?.name || '').toLowerCase();
      const clinic = (order.clinicName || order.owner?.clinicName || '').toLowerCase();
      const service = (order.serviceType || order.service_category || '').toLowerCase();
      const notes = (order.notes || '').toLowerCase();
      return (
        caseId.includes(q) ||
        patient.includes(q) ||
        dentist.includes(q) ||
        clinic.includes(q) ||
        service.includes(q) ||
        notes.includes(q)
      );
    });
  }, [pendingTasks, pendingSearch, urgencyOnly]);

  // ── Filtered All Tasks ───────────────────────────────────────────────────
  const filteredAllTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTasks.filter((order) => {
      // Stage filter
      if (stageFilter !== 'all' && (order.stage || '').toLowerCase() !== stageFilter.toLowerCase()) {
        return false;
      }
      // Search query filter
      if (!q) return true;
      const caseId = (order.caseId || '').toLowerCase();
      const patient = (order.patientName || '').toLowerCase();
      const dentist = (order.dentistName || order.owner?.name || '').toLowerCase();
      const clinic = (order.clinicName || order.owner?.clinicName || '').toLowerCase();
      const service = (order.serviceType || order.service_category || '').toLowerCase();
      const notes = (order.notes || '').toLowerCase();

      return (
        caseId.includes(q) ||
        patient.includes(q) ||
        dentist.includes(q) ||
        clinic.includes(q) ||
        service.includes(q) ||
        notes.includes(q)
      );
    });
  }, [allTasks, searchQuery, stageFilter]);

  // ── Bottom Nav Config ─────────────────────────────────────────────────────
  const bottomNavItems = useMemo(
    () => [
      {
        key: 'pending-tasks',
        label: 'Pending Tasks',
        icon: () => Ico.clock(18),
        badge: pendingCount,
      },
      {
        key: 'all-tasks',
        label: 'All Tasks',
        icon: () => Ico.labOrder(18),
      },
      {
        key: 'profile',
        label: 'Profile',
        icon: () => Ico.user(18),
      },
    ],
    [pendingCount]
  );

  // ── Render Task Card ──────────────────────────────────────────────────────
  const renderTaskCard = (order) => {
    const orderId = order.id || order._id;
    const teeth = parseTeeth(order);
    const dueDate = formatDate(order.dueDate, null);
    const priority = order.priority || 'Normal';
    const isUrgent = ['urgent', 'rush', 'high'].includes(priority.toLowerCase());
    const isUpdating = updatingOrderId === orderId;

    const dentist = formatDoctorName(order.dentistName || order.owner?.name, 'Practicing Dentist');
    const clinic = order.clinicName || order.owner?.clinicName || 'Dental Clinic';
    const rawNotes = (order.notes || '').trim();
    const noteSnippet = rawNotes ? (rawNotes.length > 72 ? `${rawNotes.slice(0, 72)}...` : rawNotes) : '';

    let nextStage = null;
    let nextLabel = '';
    if (order.stage === 'received') {
      nextStage = 'design';
      nextLabel = 'Advance to Design';
    } else if (order.stage === 'design') {
      nextStage = 'production';
      nextLabel = 'Advance to Production';
    } else if (order.stage === 'production') {
      nextStage = 'qc';
      nextLabel = 'Pass QC & Queue Delivery';
    }

    return (
      <DentzyRowCard
        key={orderId}
        avatarText={order.patientName || order.caseId}
        title={order.patientName || 'Unknown Patient'}
        onClick={() => setSelectedOrder(order)}
        badge={
          <>
            <DentzyCaseChip caseId={order.caseId || (orderId ? orderId.slice(0, 8) : 'CAS-—')} />
            {isUrgent && <DentzyStatusPill type="priority" status={priority} label={priority} />}
          </>
        }
        subtitle={[
          dentist,
          clinic,
          `${order.serviceType || 'Dental Case'}${teeth.length ? ` · Teeth: ${teeth.join(', ')}` : ''}${order.shade ? ` · Shade: ${order.shade}` : ''}`,
          noteSnippet ? `Notes: ${noteSnippet}` : null,
        ].filter(Boolean).join(' · ')}
        dateIcon={dueDate ? Ico.clock(11) : undefined}
        dateText={dueDate ? `Due ${dueDate}` : undefined}
        rightPills={
          <DentzyStatusPill
            type="workflow"
            status={order.status || order.stage || 'Pending'}
            label={order.status || (order.stage ? order.stage.toUpperCase() : 'IN PROGRESS')}
          />
        }
        actions={
          nextStage ? (
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => {
                if (nextStage === 'qc') {
                  setQcConfirmOrder(order);
                } else {
                  handleStageUpdate(orderId, nextStage);
                }
              }}
              style={{
                background: nextStage === 'qc' ? '#1e5038' : '#eef6f2',
                color: nextStage === 'qc' ? '#ffffff' : '#1e5038',
                border: nextStage === 'qc' ? 'none' : '1px solid #c8ded4',
                borderRadius: '8px',
                padding: '8px 14px',
                minHeight: '44px',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: isUpdating ? 'not-allowed' : 'pointer',
                opacity: isUpdating ? 0.6 : 1,
                whiteSpace: 'nowrap',
              }}
            >
              {isUpdating ? 'Updating...' : nextLabel}
            </button>
          ) : undefined
        }
      />
    );
  };

  const productionNavItems = useMemo(
    () => [
      {
        key: 'pending-tasks',
        label: 'Pending Tasks',
        icon: (size) => Ico.clock(size || 16),
        badge: !loadingPending && pendingCount > 0 ? pendingCount : undefined,
        onClick: () => setActiveView('pending-tasks'),
      },
      {
        key: 'all-tasks',
        label: 'All Tasks',
        icon: (size) => Ico.labOrder(size || 16),
        onClick: () => setActiveView('all-tasks'),
      },
      {
        key: 'profile',
        label: 'Profile',
        icon: (size) => Ico.user(size || 16),
        onClick: () => {
          setActiveView('profile');
          setProfileResetTick((t) => t + 1);
        },
      },
    ],
    [loadingPending, pendingCount, setActiveView]
  );

  const staffUser = {
    name: staff?.displayName || `${departmentName} Staff`,
    role: `${departmentName} Technician`,
    avatar: staff?.displayName ? staff.displayName.charAt(0).toUpperCase() : departmentName.charAt(0),
    onProfileClick: () => {
      setActiveView('profile');
      setProfileResetTick((t) => t + 1);
    },
    title: 'My Profile',
  };

  return (
    <div className="sd-shell dz-min-vh">
      {/* ── Mobile Header (<768px) or Unified Desktop Navbar + Sidebar ── */}
      {isMobile === true ? (
        <MobileHeader
          title={displayTitle}
          showLogin={false}
          onLogoClick={() => setActiveView('pending-tasks')}
          onAvatarClick={() => {
            setActiveView('profile');
            setProfileResetTick((t) => t + 1);
          }}
          rightElement={
            <button
              type="button"
              className="dz-avatar dz-avatar--sm"
              onClick={() => {
                setActiveView('profile');
                setProfileResetTick((t) => t + 1);
              }}
              aria-label="My Profile"
              title="My Profile"
              style={{ cursor: 'pointer', minWidth: '44px', minHeight: '44px' }}
            >
              {staffUser.avatar}
            </button>
          }
        />
      ) : isMobile === false ? (
        <>
          {/* ── Unified Top Navbar ────────────────────────────────────────── */}
          <PortalNavbar
            onToggleSidebar={() => setSidebarOpen(v => !v)}
            sidebarOpen={sidebarOpen}
            portalTitle={displayTitle}
            portalBadge={`${departmentName} Lab`}
            user={staffUser}
            onLogout={staffLogout}
          />

          {/* ── Unified Sidebar ───────────────────────────────────────────── */}
          <PortalSidebar
            isOpen={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
            items={productionNavItems}
            activeKey={activeView}
            user={staffUser}
            onLogout={staffLogout}
            logoutId="production-logout-btn"
          />
        </>
      ) : (
        <header
          className="m-header"
          style={{ minHeight: 'calc(56px + env(safe-area-inset-top, 0px))' }}
          aria-hidden="true"
        />
      )}

      {/* ── Main Content Area ─────────────────────────────────────────────── */}
      <main className="sd-main" style={{ maxWidth: '1200px' }}>
        
        {/* VIEW 1: Pending Tasks */}
        {activeView === 'pending-tasks' && (
          <div>
            <StaffNoticeBar authFetch={authFetch} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <h2 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#1a3028', margin: 0 }}>
                  Pending Technician Tasks
                </h2>
                <p style={{ fontSize: '0.875rem', color: '#4a7060', margin: '2px 0 0 0' }}>
                  Orders requiring production work in {departmentName}. Tap a case for full notes or advance to QC when finished.
                </p>
              </div>
              {loadingPending ? (
                <Skeleton width="86px" height="18px" borderRadius="4px" />
              ) : (
                <span
                  style={{
                    background: '#eef6f2',
                    color: '#1e5038',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                  }}
                >
                  {pendingCount} Active {pendingCount === 1 ? 'Task' : 'Tasks'}
                </span>
              )}
            </div>

            {/* Search & Urgency Filter Bar on Pending Tasks */}
            <div
              style={{
                background: '#ffffff',
                borderRadius: '14px',
                padding: '12px 14px',
                marginBottom: '16px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                border: '1px solid #e2ece6',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '10px',
                alignItems: 'center',
              }}
            >
              <DentzySearchBar
                value={pendingSearch}
                onChange={(e) => setPendingSearch(e.target.value)}
                onClear={() => setPendingSearch('')}
                placeholder="Search pending cases, patient, dentist, or notes..."
                style={{ flex: '1 1 220px', minWidth: 0, minHeight: '44px' }}
              />
              <div className="sd-filter-group" style={{ display: 'flex', gap: '4px' }}>
                <button
                  type="button"
                  className={`sd-filter-btn ${!urgencyOnly ? 'sd-filter-btn--active' : ''}`}
                  onClick={() => setUrgencyOnly(false)}
                >
                  All ({pendingCount})
                </button>
                <button
                  type="button"
                  className={`sd-filter-btn ${urgencyOnly ? 'sd-filter-btn--active' : ''}`}
                  onClick={() => setUrgencyOnly(true)}
                >
                  Urgent ({urgentPendingCount})
                </button>
              </div>
            </div>

            {loadingPending ? (
              <StaffRowSkeleton count={4} />
            ) : fetchError ? (
              <div
                role="alert"
                style={{
                  background: '#ffffff',
                  borderRadius: '16px',
                  padding: '36px 24px',
                  textAlign: 'center',
                  border: '1px solid #fecaca',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                }}
              >
                <div style={{ color: '#b91c1c', marginBottom: '12px', display: 'flex', justifyContent: 'center' }}>
                  {Ico.warn(32)}
                </div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1e2824', margin: 0 }}>
                  Could Not Load Tasks
                </h3>
                <p style={{ fontSize: '0.875rem', color: '#6b7280', margin: '6px auto 16px auto', maxWidth: '380px' }}>
                  {fetchError}
                </p>
                <button
                  type="button"
                  className="sd-btn-primary"
                  onClick={fetchPendingTasks}
                  style={{ minHeight: '44px' }}
                >
                  Retry
                </button>
              </div>
            ) : filteredPendingTasks.length === 0 ? (
              <div
                style={{
                  background: '#ffffff',
                  borderRadius: '16px',
                  padding: '48px 24px',
                  textAlign: 'center',
                  border: '1px solid #e2ece6',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                }}
              >
                <div style={{ color: '#4a7060', marginBottom: '12px', display: 'flex', justifyContent: 'center' }}>
                  {Ico.checkCircle ? Ico.checkCircle(44) : Ico.check(44)}
                </div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1a3028', margin: 0 }}>
                  {pendingSearch || urgencyOnly ? 'No Matching Tasks' : 'Queue Clear!'}
                </h3>
                <p style={{ fontSize: '0.875rem', color: '#6b7280', marginTop: '6px', maxWidth: '380px', margin: '6px auto 0 auto' }}>
                  {pendingSearch || urgencyOnly
                    ? 'Try clearing your search or urgency filter.'
                    : `No pending tasks in the ${departmentName} queue. All production orders are up to date.`}
                </p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '12px' }}>
                {filteredPendingTasks.map(renderTaskCard)}
              </div>
            )}
          </div>
        )}

        {/* VIEW 2: All Tasks */}
        {activeView === 'all-tasks' && (
          <div>
            <div style={{ marginBottom: '16px' }}>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#1a3028', margin: 0 }}>
                All Department Tasks
              </h2>
              <p style={{ fontSize: '0.875rem', color: '#4a7060', margin: '2px 0 0 0' }}>
                Complete archive of orders routed to {departmentName}.
              </p>
            </div>

            {/* Search & Filter Bar */}
            <div
              style={{
                background: '#ffffff',
                borderRadius: '14px',
                padding: '14px 16px',
                marginBottom: '16px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                border: '1px solid #e2ece6',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              {/* Search input */}
              <DentzySearchBar
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery('')}
                placeholder="Search by Case ID, patient, dentist, clinic, or notes..."
                style={{ minHeight: '44px' }}
              />

              {/* Status Filter Pills */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#4a7060', marginRight: '4px' }}>
                  Stage:
                </span>
                {['all', 'received', 'design', 'production', 'qc', 'dispatched', 'completed'].map((stageKey) => {
                  const isSelected = stageFilter === stageKey;
                  return (
                    <button
                      key={stageKey}
                      type="button"
                      className={`sd-filter-btn ${isSelected ? 'sd-filter-btn--active' : ''}`}
                      onClick={() => setStageFilter(stageKey)}
                      style={{
                        borderRadius: '9999px',
                        textTransform: 'capitalize',
                        background: isSelected ? '#1e5038' : '#eef2f0',
                        color: isSelected ? '#ffffff' : '#1e2824',
                      }}
                    >
                      {stageKey === 'all' ? 'All Stages' : stageKey}
                    </button>
                  );
                })}
              </div>
            </div>

            {loadingAll ? (
              <StaffRowSkeleton count={4} />
            ) : allFetchError ? (
              <div
                role="alert"
                style={{
                  background: '#ffffff',
                  borderRadius: '16px',
                  padding: '36px 24px',
                  textAlign: 'center',
                  border: '1px solid #fecaca',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                }}
              >
                <div style={{ color: '#b91c1c', marginBottom: '12px', display: 'flex', justifyContent: 'center' }}>
                  {Ico.warn(32)}
                </div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1e2824', margin: 0 }}>
                  Could Not Load Tasks
                </h3>
                <p style={{ fontSize: '0.875rem', color: '#6b7280', margin: '6px auto 16px auto', maxWidth: '380px' }}>
                  {allFetchError}
                </p>
                <button
                  type="button"
                  className="sd-btn-primary"
                  onClick={fetchAllTasks}
                  style={{ minHeight: '44px' }}
                >
                  Retry
                </button>
              </div>
            ) : filteredAllTasks.length === 0 ? (
              <div
                style={{
                  background: '#ffffff',
                  borderRadius: '16px',
                  padding: '48px 24px',
                  textAlign: 'center',
                  border: '1px solid #e2ece6',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                }}
              >
                <div style={{ color: '#4a7060', marginBottom: '12px', display: 'flex', justifyContent: 'center' }}>
                  {Ico.labOrder(40)}
                </div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#1a3028', margin: 0 }}>
                  No Tasks Found
                </h3>
                <p style={{ fontSize: '0.875rem', color: '#6b7280', marginTop: '6px' }}>
                  {searchQuery || stageFilter !== 'all'
                    ? 'Try adjusting your search query or stage filters.'
                    : `No tasks have been assigned to ${departmentName} yet.`}
                </p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '12px' }}>
                {filteredAllTasks.map(renderTaskCard)}
              </div>
            )}
          </div>
        )}

        {/* VIEW 3: Profile */}
        {activeView === 'profile' && <StaffSettingsView resetTick={profileResetTick} />}

      </main>

      {/* ── Read-Only Order Notes & Details Modal ─────────────────────────── */}
      {selectedOrder && (
        <OrderDetailModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          isAdmin={false}
        />
      )}

      {/* ── QC Pass Confirmation Dialog ───────────────────────────────────── */}
      <ConfirmDialog
        isOpen={Boolean(qcConfirmOrder)}
        title="Pass QC & Queue Delivery?"
        message={
          qcConfirmOrder
            ? `Confirm ${qcConfirmOrder.caseId || 'this order'} for ${qcConfirmOrder.patientName || 'this patient'} has passed QC? This will automatically queue a delivery pickup task.`
            : ''
        }
        confirmText="Pass QC & Queue Delivery"
        cancelText="Cancel"
        type="primary"
        loading={Boolean(qcConfirmOrder && updatingOrderId === (qcConfirmOrder.id || qcConfirmOrder._id))}
        onConfirm={async () => {
          if (!qcConfirmOrder) return;
          const oid = qcConfirmOrder.id || qcConfirmOrder._id;
          await handleStageUpdate(oid, 'qc');
          setQcConfirmOrder(null);
        }}
        onCancel={() => setQcConfirmOrder(null)}
      />

      {/* ── Mobile Bottom Navigation ──────────────────────────────────────── */}
      <TwentyFirstBottomNav
        items={bottomNavItems}
        activeKey={activeView}
        onChange={(key) => {
          setActiveView(key);
          if (key === 'profile') setProfileResetTick((t) => t + 1);
        }}
        layoutId="production-bottom-nav"
      />

    </div>
  );
}
