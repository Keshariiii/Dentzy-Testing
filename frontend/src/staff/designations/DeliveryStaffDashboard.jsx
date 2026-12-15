'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useStaffAuth } from '../StaffAuthContext';
import { useToast } from '../../context/ToastContext';
import { Icons as Ico } from '../../components/common/DashboardIcons';
import { TwentyFirstBottomNav } from '../../components/ui/twentyfirst-bottom-nav';
import StaffNoticeBar from '../../components/common/StaffNoticeBar';
import StaffSettingsView from '../common/StaffSettingsView';
import { StaffRowSkeleton } from '../../components/SkeletonBlocks';
import { DentzyRowCard, DentzyCaseChip, DentzyStatusPill } from '../../components/common/DentzyCard';
import DentzySearchBar from '../../components/common/DentzySearchBar';
import PortalNavbar from '../../components/common/PortalNavbar';
import PortalSidebar from '../../components/common/PortalSidebar';
import MobileHeader from '../../components/mobile/MobileHeader';
import useIsMobile from '../../hooks/useIsMobile';
import useDashboardUrlState from '../../hooks/useDashboardUrlState';
import { parseTeeth } from '../../utils/teeth';
import { formatDate, formatDoctorName } from '../../utils/format';
import '../StaffDashboard.css';

function formatTime(dateStr) {
  if (!dateStr) return null;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

/**
 * DeliveryStaffDashboard — Dedicated dashboard for Delivery personnel.
 * 2 Tabs: 'delivery' | 'profile'. Default: 'delivery'.
 * Mobile: TwentyFirstBottomNav with 2 items (map with pending badge, profile).
 */
export default function DeliveryStaffDashboard() {
  const { authFetch, STAFF_API, staff, staffLogout } = useStaffAuth();
  const { showToast } = useToast();
  const isMobile = useIsMobile();
  const apiBase = STAFF_API || '/api/staff';

  const [rawActiveTab, setActiveTab] = useDashboardUrlState('tab', 'delivery');
  const activeTab = rawActiveTab === 'profile' ? 'profile' : 'delivery';
  const [profileResetTick, setProfileResetTick] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [filterType, setFilterType] = useState('pending'); // 'pending' | 'completed'
  const [searchQuery, setSearchQuery] = useState('');
  const [deliveries, setDeliveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);

  // ── Fetch deliveries from GET /api/staff/deliveries ──────────────────────
  const fetchDeliveries = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`${apiBase}/deliveries`);
      if (res.ok) {
        const data = await res.json();
        setDeliveries(data.deliveries || data.orders || []);
      } else {
        showToast('Failed to load deliveries.', 'error');
      }
    } catch (err) {
      showToast('Network error while loading deliveries.', 'error');
    } finally {
      setLoading(false);
    }
  }, [authFetch, apiBase, showToast]);

  useEffect(() => {
    fetchDeliveries();
  }, [fetchDeliveries]);

  // ── Status update: PATCH /api/staff/deliveries/:orderId/status ──────────
  const handleUpdateDeliveryStatus = async (orderId, newStatus) => {
    setUpdatingId(orderId);
    try {
      const res = await authFetch(`${apiBase}/deliveries/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || (newStatus === 'completed' ? 'Delivery marked as completed.' : 'Dispatched successfully!'));
        // Optimistically update list
        setDeliveries((prev) =>
          prev.map((item) => {
            if ((item.id || item._id) === orderId || item.caseId === orderId) {
              const stage = newStatus === 'completed' ? 'completed' : 'dispatched';
              const deliveryStatus = newStatus === 'completed' ? 'Delivered' : 'Out for Delivery';
              return {
                ...item,
                stage,
                deliveryStatus,
                taskStatus: newStatus,
                completed_at: newStatus === 'completed' ? new Date().toISOString() : item.completed_at,
              };
            }
            return item;
          })
        );
        fetchDeliveries();
      } else {
        showToast(data.message || 'Failed to update delivery status.', 'error');
      }
    } catch {
      showToast('Network error updating delivery status.', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  // ── Count and filter calculations ─────────────────────────────────────────
  const pendingDeliveries = useMemo(() => {
    return deliveries.filter((d) => d.stage !== 'completed' && d.deliveryStatus !== 'Delivered');
  }, [deliveries]);

  const completedDeliveries = useMemo(() => {
    return deliveries.filter((d) => d.stage === 'completed' || d.deliveryStatus === 'Delivered');
  }, [deliveries]);

  const displayedDeliveries = useMemo(() => {
    const list = filterType === 'pending' ? pendingDeliveries : completedDeliveries;
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    return list.filter((d) => {
      const caseId = (d.caseId || '').toLowerCase();
      const patient = (d.patientName || '').toLowerCase();
      const dentist = (d.dentistName || d.owner?.name || '').toLowerCase();
      const clinic = (d.clinicName || d.owner?.clinicName || '').toLowerCase();
      const address = (d.deliveryAddress || d.owner?.address || '').toLowerCase();
      return (
        caseId.includes(q) ||
        patient.includes(q) ||
        dentist.includes(q) ||
        clinic.includes(q) ||
        address.includes(q)
      );
    });
  }, [filterType, pendingDeliveries, completedDeliveries, searchQuery]);

  // ── Mobile Bottom Navigation Items ────────────────────────────────────────
  const mobileNavItems = useMemo(
    () => [
      {
        key: 'delivery',
        label: 'Deliveries',
        icon: (active) => Ico.map(typeof active === 'number' ? active : (active ? 20 : 18)),
        badge: pendingDeliveries.length > 0 ? pendingDeliveries.length : undefined,
      },
      {
        key: 'profile',
        label: 'Profile',
        icon: (active) => Ico.user(typeof active === 'number' ? active : (active ? 20 : 18)),
      },
    ],
    [pendingDeliveries.length]
  );

  const deliveryNavItems = useMemo(
    () => [
      {
        key: 'delivery',
        label: 'Deliveries',
        icon: (size) => Ico.map(size || 16),
        badge: pendingDeliveries.length > 0 ? pendingDeliveries.length : undefined,
        onClick: () => setActiveTab('delivery'),
      },
      {
        key: 'profile',
        label: 'Profile',
        icon: (size) => Ico.user(size || 16),
        onClick: () => {
          setActiveTab('profile');
          setProfileResetTick((t) => t + 1);
        },
      },
    ],
    [pendingDeliveries.length, setActiveTab]
  );

  const staffUser = {
    name: staff?.displayName || 'Delivery Staff',
    role: 'Delivery Specialist',
    avatar: staff?.displayName ? staff.displayName.charAt(0).toUpperCase() : 'D',
    onProfileClick: () => {
      setActiveTab('profile');
      setProfileResetTick((t) => t + 1);
    },
    title: 'My Profile',
  };

  return (
    <div className="sd-shell">
      {/* ── Mobile Header (<768px) or Unified Desktop Navbar + Sidebar ── */}
      {isMobile === true ? (
        <MobileHeader
          title="Delivery & Logistics"
          showLogin={false}
          onLogoClick={() => setActiveTab('delivery')}
          onAvatarClick={() => {
            setActiveTab('profile');
            setProfileResetTick((t) => t + 1);
          }}
          rightElement={
            <button
              type="button"
              className="dz-avatar dz-avatar--sm"
              onClick={() => {
                setActiveTab('profile');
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
            portalTitle="Delivery & Logistics"
            portalBadge="Logistics Portal"
            user={staffUser}
            onLogout={staffLogout}
          />

          {/* ── Unified Sidebar ───────────────────────────────────────────── */}
          <PortalSidebar
            isOpen={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
            items={deliveryNavItems}
            activeKey={activeTab}
            user={staffUser}
            onLogout={staffLogout}
            logoutId="delivery-logout-btn"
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
        {activeTab === 'profile' ? (
          <StaffSettingsView resetTick={profileResetTick} />
        ) : (
          <div>
            <StaffNoticeBar />
            {/* ── Section Title & Filter Toggle ───────────────────────────────── */}
            <div className="sd-section-header" style={{ flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
              <div>
                <h2 className="sd-section-title" style={{ margin: 0 }}>Dispatch Queue</h2>
                <div style={{ fontSize: '0.8rem', color: '#4a7060', marginTop: '2px' }}>
                  {pendingDeliveries.length} pending pickup/dispatch · {completedDeliveries.length} delivered
                </div>
              </div>

              <div className="sd-controls" style={{ flexWrap: 'wrap', gap: '8px' }}>
                {/* Search Bar */}
                <DentzySearchBar
                  placeholder="Search clinic, case ID, address..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onClear={() => setSearchQuery('')}
                  style={{ minWidth: 0, flex: '1 1 220px' }}
                />

                {/* Filter Pills: Pending vs Completed */}
                <div className="sd-filter-group" style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    className={`sd-filter-btn ${filterType === 'pending' ? 'sd-filter-btn--active' : ''}`}
                    onClick={() => setFilterType('pending')}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', minHeight: '44px' }}
                  >
                    <span>Pending Deliveries</span>
                    <span
                      style={{
                        padding: '1px 6px',
                        borderRadius: '10px',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        background: filterType === 'pending' ? '#e8f5ee' : '#e2ece6',
                        color: '#1e5038',
                      }}
                    >
                      {pendingDeliveries.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`sd-filter-btn ${filterType === 'completed' ? 'sd-filter-btn--active' : ''}`}
                    onClick={() => setFilterType('completed')}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', minHeight: '44px' }}
                  >
                    <span>Completed</span>
                    <span
                      style={{
                        padding: '1px 6px',
                        borderRadius: '10px',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        background: filterType === 'completed' ? '#e8f5ee' : '#e2ece6',
                        color: '#1e5038',
                      }}
                    >
                      {completedDeliveries.length}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* ── Deliveries List ─────────────────────────────────────────────── */}
            {loading ? (
              <div style={{ marginTop: '12px' }}>
                <StaffRowSkeleton count={4} />
              </div>
            ) : displayedDeliveries.length === 0 ? (
              <div
                style={{
                  background: '#fff',
                  borderRadius: '16px',
                  padding: '48px 20px',
                  textAlign: 'center',
                  boxShadow: '0 2px 10px rgba(0,0,0,0.04)',
                }}
              >
                <div style={{ display: 'inline-flex', padding: '16px', borderRadius: '50%', background: '#eef5f1', color: '#1e5038', marginBottom: '12px' }}>
                  {Ico.map(36)}
                </div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#1e2824', margin: '0 0 6px 0' }}>
                  {searchQuery ? 'No matching deliveries' : filterType === 'pending' ? 'No pending deliveries' : 'No completed deliveries'}
                </h3>
                <p style={{ fontSize: '0.875rem', color: '#6b7280', margin: 0 }}>
                  {searchQuery
                    ? 'Try adjusting your search criteria.'
                    : filterType === 'pending'
                    ? 'All orders ready for delivery have been completed.'
                    : 'Delivered orders will appear here once finalized.'}
                </p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '12px' }}>
                {displayedDeliveries.map((delivery) => {
                  const orderId = delivery.id || delivery._id || delivery.caseId;
                  const isUpdating = updatingId === orderId;
                  const teeth = parseTeeth(delivery);
                  const isQCReady = delivery.stage === 'qc' || delivery.deliveryStatus === 'Ready for Pickup (QC Passed)';
                  const isDispatched = delivery.stage === 'dispatched' || delivery.deliveryStatus === 'Out for Delivery';
                  const isDelivered = delivery.stage === 'completed' || delivery.deliveryStatus === 'Delivered';

                  const clinicName = delivery.clinicName || delivery.owner?.clinicName || 'Clinic Name Not Provided';
                  const dentistName = formatDoctorName(delivery.dentistName || delivery.owner?.name, 'Dentist');
                  const address = delivery.deliveryAddress || delivery.owner?.address || 'Address not listed';
                  const phone = delivery.contactPhone || delivery.owner?.phone || '';

                  const isUrgent = (delivery.priority || '').toLowerCase() === 'urgent';
                  const dateLabel = delivery.completed_at
                    ? `Delivered ${formatDate(delivery.completed_at)}${formatTime(delivery.completed_at) ? ` ${formatTime(delivery.completed_at)}` : ''}`
                    : delivery.dueDate
                    ? `Due ${formatDate(delivery.dueDate)}`
                    : undefined;

                  const statusPill = isDelivered ? (
                    <DentzyStatusPill type="workflow" status="Completed" label="Delivered" />
                  ) : isDispatched ? (
                    <DentzyStatusPill type="workflow" status="dispatched" label="Out for Delivery" />
                  ) : isQCReady ? (
                    <DentzyStatusPill type="workflow" status="qc" label="QC Passed · Ready" />
                  ) : (
                    <DentzyStatusPill type="workflow" status={delivery.stage || 'Pending'} label={delivery.deliveryStatus || 'Pending'} />
                  );

                  return (
                    <DentzyRowCard
                      key={orderId}
                      avatarText={clinicName}
                      title={clinicName}
                      badge={
                        <>
                          <DentzyCaseChip caseId={delivery.caseId || orderId} />
                          {isUrgent && <DentzyStatusPill type="priority" status="urgent" label="URGENT" />}
                        </>
                      }
                      subtitle={`${dentistName} · ${delivery.patientName || 'Unnamed Patient'} · ${delivery.serviceType || 'Dental Case'}${teeth.length > 0 ? ` (${teeth.length}u)` : ''} · ${address}`}
                      dateIcon={dateLabel ? Ico.calendar(11) : undefined}
                      dateText={dateLabel}
                      rightPills={statusPill}
                      actions={
                        (phone || !isDelivered) ? (
                          <>
                            {phone && (
                              <a
                                href={`tel:${phone.replace(/\s+/g, '')}`}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  background: '#1e5038',
                                  color: '#ffffff',
                                  textDecoration: 'none',
                                  padding: '8px 12px',
                                  minHeight: '44px',
                                  borderRadius: '8px',
                                  fontSize: '0.8rem',
                                  fontWeight: 700,
                                  boxSizing: 'border-box',
                                }}
                                title="Call clinic contact number"
                              >
                                {Ico.phone(13)}
                                <span>Call {phone}</span>
                              </a>
                            )}
                            {!isDelivered && isQCReady && (
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => handleUpdateDeliveryStatus(orderId, 'in_progress')}
                                style={{
                                  background: '#1e5038',
                                  color: '#ffffff',
                                  border: 'none',
                                  borderRadius: '10px',
                                  padding: '8px 14px',
                                  minHeight: '44px',
                                  fontSize: '0.82rem',
                                  fontWeight: 700,
                                  cursor: isUpdating ? 'wait' : 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  opacity: isUpdating ? 0.7 : 1,
                                }}
                              >
                                {Ico.truck(14)}
                                <span>{isUpdating ? 'Dispatching...' : 'Start Delivery / Mark Dispatched'}</span>
                              </button>
                            )}
                            {!isDelivered && isDispatched && (
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => handleUpdateDeliveryStatus(orderId, 'completed')}
                                style={{
                                  background: '#15803d',
                                  color: '#ffffff',
                                  border: 'none',
                                  borderRadius: '10px',
                                  padding: '8px 14px',
                                  minHeight: '44px',
                                  fontSize: '0.82rem',
                                  fontWeight: 700,
                                  cursor: isUpdating ? 'wait' : 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  opacity: isUpdating ? 0.7 : 1,
                                }}
                              >
                                {Ico.checkCircle(14, 2.5)}
                                <span>{isUpdating ? 'Marking Delivered...' : 'Mark as Delivered'}</span>
                              </button>
                            )}
                          </>
                        ) : undefined
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ── Mobile Bottom Navigation ──────────────────────────────────────── */}
      <TwentyFirstBottomNav
        items={mobileNavItems}
        activeKey={activeTab}
        onChange={(key) => {
          setActiveTab(key);
          if (key === 'profile') setProfileResetTick((t) => t + 1);
        }}
        layoutId="delivery-bottom-nav"
      />
    </div>
  );
}
