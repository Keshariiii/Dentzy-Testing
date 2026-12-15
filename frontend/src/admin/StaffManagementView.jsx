'use client';
/**
 * StaffManagementView — Shared staff management component for Admin Dashboard.
 * Sub-views: Members, Attendance, Inventory, Metrics.
 * Ponytail: one component, shared by desktop + mobile.
 * Impeccable: no emojis, no card borders (shadows only), premium micro-animations.
 */
import React, { useState, useEffect, useCallback, useMemo, useContext } from 'react';
import TwentyFirstIconButton from '../components/ui/twentyfirst-icon-button';
import { AdminAuthContext } from './AdminAuthContext';
import { formatOrderDateTime } from '../utils/format';
import { CANONICAL_STAFF_DESIGNATIONS, isExecutiveRole } from '../utils/roles';
import { safeShowPicker } from '../utils/appleCompat';
import { useIsMobile } from '../hooks/useIsMobile';
import { AttendanceRowsSkeleton, StaffRowSkeleton } from '../components/SkeletonBlocks';
import BaseModal from '../components/ui/BaseModal';
import DentzySearchBar from '../components/common/DentzySearchBar';
import EmptyState from '../components/common/EmptyState';
import { DentzyCard, DentzyRowCard, DentzyCaseChip, DentzyStatusPill } from '../components/common/DentzyCard';

const DESIGNATIONS = CANONICAL_STAFF_DESIGNATIONS;

const SUB_VIEWS = [
  { key: 'members', label: 'Members' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'metrics', label: 'Metrics' },
];

const matchesStaffQuery = (s, query, includeEmployeeId = true) => {
  const q = (query || '').trim().toLowerCase();
  if (!q) return true;
  return (
    (s.displayName || '').toLowerCase().includes(q) ||
    (s.username || '').toLowerCase().includes(q) ||
    (s.designation || '').toLowerCase().includes(q) ||
    (includeEmployeeId && String(s.employeeId || '').toLowerCase().includes(q))
  );
};

const StaffManagementView = ({
  authFetch, ADMIN_API, showToast,
  staffList, loadingStaff, staffSearch, setStaffSearch,
  fetchStaff, setStaffList, Ico, setConfirmConfig,
  activeSubView, onSubViewChange, hideSubNav = false,
}) => {
  const adminAuth = useContext(AdminAuthContext);
  const currentAdmin = adminAuth?.admin || null;
  const callerIsExecutive = Boolean(
    currentAdmin?.isExecutiveStaff || (currentAdmin?.designation && isExecutiveRole(currentAdmin.designation))
  );
  const canManageStaff = (target) => !isExecutiveRole(target?.designation) || callerIsExecutive;
  const isSelfStaff = (target) => Boolean(
    currentAdmin?.id && target?.id && String(currentAdmin.id) === String(target.id)
  );
  const assignableDesignations = useMemo(
    () => DESIGNATIONS.filter((d) => callerIsExecutive || !isExecutiveRole(d)),
    [callerIsExecutive]
  );
  const defaultCreateDesignation = useMemo(
    () => assignableDesignations.find((d) => !isExecutiveRole(d)) || assignableDesignations[0] || 'Receptionist',
    [assignableDesignations]
  );

  const [internalSubView, setInternalSubView] = useState('members');
  const subView = activeSubView !== undefined ? activeSubView : internalSubView;
  const setSubView = onSubViewChange || setInternalSubView;
  const hookIsMobile = useIsMobile();
  const isMobileView = Boolean(hideSubNav || hookIsMobile);
  const [staffStatusFilter, setStaffStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'
  const [staffSortOrder, setStaffSortOrder] = useState('desc');
  const [attendanceSearch, setAttendanceSearch] = useState('');
  const [inventorySearch, setInventorySearch] = useState('');
  const [metricsSearch, setMetricsSearch] = useState('');

  // Ponytail: ensure staff list is fetched whenever StaffManagementView mounts or subView is members
  useEffect(() => {
    fetchStaff?.();
  }, [fetchStaff]);

  // ── Create Staff Modal ──────────────────────────────────────────────────
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({ displayName: '', username: '', password: '', email: '', designation: 'Receptionist' });
  const [createError, setCreateError] = useState('');
  const [createSaving, setCreateSaving] = useState(false);

  const handleCreateStaff = async () => {
    setCreateError('');
    if (!createForm.displayName.trim() || !createForm.username.trim() || !createForm.password.trim()) {
      setCreateError('All fields are required.');
      return;
    }
    if (createForm.password.length < 8) {
      setCreateError('Password must be at least 8 characters.');
      return;
    }
    setCreateSaving(true);
    try {
      const res = await authFetch(`${ADMIN_API}/staff`, {
        method: 'POST',
        body: JSON.stringify({
          displayName: createForm.displayName.trim(),
          username: createForm.username.trim(),
          password: createForm.password,
          email: createForm.email.trim(),
          designation: createForm.designation,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Staff account created.');
        setShowCreateModal(false);
        setCreateForm({ displayName: '', username: '', password: '', email: '', designation: defaultCreateDesignation });
        fetchStaff();
      } else {
        setCreateError(data.message || 'Failed to create staff.');
      }
    } catch { setCreateError('Network error.'); }
    setCreateSaving(false);
  };

  // ── Toggle Staff Status ─────────────────────────────────────────────────
  const handleToggleStatus = (staff) => {
    const newStatus = staff.status === 'active' ? 'deactivate' : 'activate';
    setConfirmConfig({
      title: `${newStatus.charAt(0).toUpperCase() + newStatus.slice(1)} Staff`,
      message: `Are you sure you want to ${newStatus} "${staff.displayName}"?`,
      type: newStatus === 'deactivate' ? 'warning' : 'primary',
      confirmText: newStatus.charAt(0).toUpperCase() + newStatus.slice(1),
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        try {
          const res = await authFetch(`${ADMIN_API}/staff/${staff.id}/status`, { method: 'PATCH' });
          const data = await res.json();
          if (res.ok) { showToast(data.message || 'Status updated.'); fetchStaff(); }
          else showToast(data.message || 'Failed', 'error');
        } catch { showToast('Network error', 'error'); }
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null),
    });
  };

  // ── Delete Staff ────────────────────────────────────────────────────────
  const handleDeleteStaff = (staff) => {
    setConfirmConfig({
      title: 'Delete Staff',
      message: `Are you sure you want to delete "${staff.displayName}"? This cannot be undone.`,
      type: 'danger',
      confirmText: 'Delete',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        try {
          const res = await authFetch(`${ADMIN_API}/staff/${staff.id}`, { method: 'DELETE' });
          const data = await res.json();
          if (res.ok) {
            showToast(data.message || 'Staff deleted.');
            if (attendanceStaff?.id === staff.id) setAttendanceStaff(null);
            if (editStaff?.id === staff.id) setEditStaff(null);
            fetchStaff();
          } else {
            showToast(data.message || 'Failed', 'error');
          }
        } catch { showToast('Network error', 'error'); }
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null),
    });
  };

  // ── Attendance State ────────────────────────────────────────────────────
  const [attendanceStaff, setAttendanceStaff] = useState(null); // staff member being marked
  const [attendanceDate, setAttendanceDate] = useState(new Date().toISOString().slice(0, 10));
  const [attendanceStatus, setAttendanceStatus] = useState('Present');
  const [attendanceSaving, setAttendanceSaving] = useState(false);
  const [attendanceHistory, setAttendanceHistory] = useState([]);
  const [attendanceMonth, setAttendanceMonth] = useState(new Date().toISOString().slice(0, 7));
  const [selectedStaffForHistory, setSelectedStaffForHistory] = useState(null);
  const [attendanceLoadedKey, setAttendanceLoadedKey] = useState(null);
  const attendanceLoading = Boolean(attendanceDate && attendanceLoadedKey !== attendanceDate);

  const handleMarkAttendance = async () => {
    if (!attendanceStaff) return;
    setAttendanceSaving(true);
    try {
      const res = await authFetch(`${ADMIN_API}/staff/${attendanceStaff.id}/attendance`, {
        method: 'POST',
        body: JSON.stringify({ date: attendanceDate, status: attendanceStatus }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Attendance marked.');
        setAttendanceStaff(null);
      } else showToast(data.message || 'Failed', 'error');
    } catch { showToast('Network error', 'error'); }
    setAttendanceSaving(false);
  };

  const fetchAttendance = useCallback(async (date = attendanceDate) => {
    try {
      if (selectedStaffForHistory) {
        const res = await authFetch(`${ADMIN_API}/staff/${selectedStaffForHistory.id}/attendance?month=${attendanceMonth}`);
        if (res.ok) {
          const data = await res.json();
          setAttendanceHistory(data.attendance || []);
        }
      }
    } catch {} finally {
      setAttendanceLoadedKey(date);
    }
  }, [authFetch, ADMIN_API, selectedStaffForHistory, attendanceMonth, attendanceDate]);

  const fetchAttendanceHistory = useCallback(async (staffId) => {
    try {
      const res = await authFetch(`${ADMIN_API}/staff/${staffId}/attendance?month=${attendanceMonth}`);
      if (res.ok) {
        const data = await res.json();
        setAttendanceHistory(data.attendance || []);
      }
    } catch {} finally {
      setAttendanceLoadedKey(attendanceDate);
    }
  }, [authFetch, ADMIN_API, attendanceMonth, attendanceDate]);

  useEffect(() => {
    if (selectedStaffForHistory) {
      setAttendanceLoadedKey(null);
      fetchAttendanceHistory(selectedStaffForHistory.id);
    }
  }, [selectedStaffForHistory, attendanceMonth, fetchAttendanceHistory]);

  useEffect(() => {
    if (subView === 'attendance') {
      fetchAttendance(attendanceDate);
    }
  }, [subView, attendanceDate, fetchAttendance]);

  // ── Inventory State ─────────────────────────────────────────────────────
  const [inventory, setInventory] = useState([]);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [showAddItem, setShowAddItem] = useState(false);
  const [itemForm, setItemForm] = useState({ item_name: '', quantity: '', unit: 'pcs', min_stock: '' });
  const [itemFormError, setItemFormError] = useState('');
  const [itemFormSaving, setItemFormSaving] = useState(false);

  const fetchInventory = useCallback(async () => {
    setLoadingInventory(true);
    try {
      const res = await authFetch(`${ADMIN_API}/staff/inventory`);
      if (res.ok) { const d = await res.json(); setInventory(d.items || []); }
    } catch {} finally {
      setLoadingInventory(false);
    }
  }, [authFetch, ADMIN_API]);

  useEffect(() => { if (subView === 'inventory') fetchInventory(); }, [subView, fetchInventory]);

  const handleAddItem = async () => {
    setItemFormError('');
    if (!itemForm.item_name.trim() || !itemForm.unit.trim()) {
      setItemFormError('Item name and unit are required.');
      return;
    }
    setItemFormSaving(true);
    try {
      const res = await authFetch(`${ADMIN_API}/staff/inventory`, {
        method: 'POST',
        body: JSON.stringify({
          item_name: itemForm.item_name.trim(),
          quantity: parseInt(itemForm.quantity) || 0,
          unit: itemForm.unit.trim(),
          min_stock: parseInt(itemForm.min_stock) || 0,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast('Item added.');
        setShowAddItem(false);
        setItemForm({ item_name: '', quantity: '', unit: 'pcs', min_stock: '' });
        fetchInventory();
      } else setItemFormError(data.message || 'Failed');
    } catch { setItemFormError('Network error.'); }
    setItemFormSaving(false);
  };

  const handleUpdateStock = async (item, delta) => {
    const newQty = Math.max(0, (item.quantity || 0) + delta);
    try {
      const res = await authFetch(`${ADMIN_API}/staff/inventory/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: newQty }),
      });
      if (res.ok) fetchInventory();
      else showToast('Failed to update stock', 'error');
    } catch { showToast('Network error', 'error'); }
  };

  const handleDeleteItem = (item) => {
    setConfirmConfig({
      title: 'Delete Item',
      message: `Remove "${item.item_name}" from inventory?`,
      type: 'danger',
      confirmText: 'Delete',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, loading: true }));
        try {
          const res = await authFetch(`${ADMIN_API}/staff/inventory/${item.id}`, { method: 'DELETE' });
          if (res.ok) { showToast('Item deleted.'); fetchInventory(); }
          else showToast('Failed', 'error');
        } catch { showToast('Network error', 'error'); }
        setConfirmConfig(null);
      },
      onCancel: () => setConfirmConfig(null),
    });
  };

  // ── Metrics State ───────────────────────────────────────────────────────
  const [metrics, setMetrics] = useState(null);
  const [metricsMonth, setMetricsMonth] = useState(new Date().toISOString().slice(0, 7));
  const [loadingMetrics, setLoadingMetrics] = useState(true);

  const fetchMetrics = useCallback(async () => {
    setLoadingMetrics(true);
    try {
      const res = await authFetch(`${ADMIN_API}/staff/metrics?month=${metricsMonth}`);
      if (res.ok) { const d = await res.json(); setMetrics(d); }
    } catch {} finally {
      setLoadingMetrics(false);
    }
  }, [authFetch, ADMIN_API, metricsMonth]);

  useEffect(() => { if (subView === 'metrics') fetchMetrics(); }, [subView, metricsMonth, fetchMetrics]);

  // ── Edit Staff Modal ────────────────────────────────────────────────────
  const [editStaff, setEditStaff] = useState(null);
  const [editForm, setEditForm] = useState({ displayName: '', email: '', designation: '' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const openEditModal = (s) => {
    setEditStaff(s);
    setEditForm({ displayName: s.displayName || '', email: s.email || '', designation: s.designation || defaultCreateDesignation });
    setEditError('');
  };

  const handleEditStaff = async () => {
    setEditError('');
    if (!editForm.displayName.trim()) { setEditError('Display name is required.'); return; }
    setEditSaving(true);
    try {
      const res = await authFetch(`${ADMIN_API}/staff/${editStaff.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editForm),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || 'Staff updated.');
        setEditStaff(null);
        fetchStaff();
      } else setEditError(data.message || 'Failed');
    } catch { setEditError('Network error.'); }
    setEditSaving(false);
  };

  // ── Active vs. Archived counts & strictly separated staff lists ─────────
  const activeStaffCount = useMemo(
    () => (staffList || []).filter(s => s.status === 'active').length,
    [staffList]
  );
  const archivedStaffCount = useMemo(
    () => (staffList || []).filter(s => s.status !== 'active').length,
    [staffList]
  );

  const filteredStaff = useMemo(() => {
    const list = (staffList || []).filter((s) => {
      if (staffStatusFilter === 'active' && s.status !== 'active') return false;
      if (staffStatusFilter === 'inactive' && s.status === 'active') return false;
      return matchesStaffQuery(s, staffSearch);
    });
    return [...list].sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return staffSortOrder === 'asc' ? ta - tb : tb - ta;
    });
  }, [staffList, staffStatusFilter, staffSearch, staffSortOrder]);

  const activeAttendanceStaff = useMemo(
    () => (staffList || []).filter(s => s.status === 'active'),
    [staffList]
  );

  const filteredAttendanceStaff = useMemo(
    () => activeAttendanceStaff.filter(s => matchesStaffQuery(s, attendanceSearch)),
    [activeAttendanceStaff, attendanceSearch]
  );

  const filteredInventory = useMemo(() => {
    const q = inventorySearch.trim().toLowerCase();
    if (!q) return inventory;
    return inventory.filter(item =>
      (item.item_name || '').toLowerCase().includes(q) ||
      (item.unit || '').toLowerCase().includes(q)
    );
  }, [inventory, inventorySearch]);

  const rankedActiveLeaderboard = useMemo(
    () => (metrics?.leaderboard || [])
      .filter(s => s.status === 'active')
      .map((s, idx) => ({ ...s, _rank: idx + 1 })),
    [metrics]
  );

  const filteredLeaderboard = useMemo(
    () => rankedActiveLeaderboard.filter(s => matchesStaffQuery(s, metricsSearch, false)),
    [rankedActiveLeaderboard, metricsSearch]
  );

  /* ── Shared Styles ─────────────────────────────────────────────────────── */
  const inputStyle = {
    padding: '8px 12px', borderRadius: '8px', border: '1px solid #d4ddd8',
    background: '#ffffff', color: '#1a3028', fontSize: isMobileView ? '1rem' : '0.82rem',
    minHeight: isMobileView ? '44px' : undefined, outline: 'none', boxSizing: 'border-box',
  };

  const modalActionBtnStyle = {
    width: '100%', minHeight: '44px', padding: '10px 14px', borderRadius: '10px',
    fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer', display: 'flex',
    alignItems: 'center', justifyContent: 'center', gap: '8px', fontFamily: 'inherit',
    transition: 'background 0.15s ease, border-color 0.15s ease',
  };

  const mobileManageHint = isMobileView ? (
    <span style={{
      marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '2px',
      fontSize: '0.78rem', fontWeight: 700, color: '#1e5038',
    }}>
      Manage {Ico.chevronRight ? Ico.chevronRight(14) : '›'}
    </span>
  ) : null;

  return (
    <div>
      {/* Sub-Nav -- hidden when parent controls navigation (e.g. mobile landing cards) */}
      {!hideSubNav && (
        <div style={{ display: 'flex', gap: '8px', padding: '12px 0', marginBottom: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
          {SUB_VIEWS.map((sub) => (
            <button
              key={sub.key}
              type="button"
              onClick={() => setSubView(sub.key)}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                background: subView === sub.key ? '#1e5038' : '#f0f7f3',
                color: subView === sub.key ? '#fff' : '#4a7060',
                fontWeight: 600,
                fontSize: '0.82rem',
                transition: 'all 0.2s ease',
              }}
            >
              {sub.label}
            </button>
          ))}
        </div>
      )}

      {/* ── MEMBERS ────────────────────────────────────── */}
      {subView === 'members' && (
        <div>
          <div style={{ marginBottom: hideSubNav ? '8px' : '12px', maxWidth: hideSubNav ? '100%' : '340px' }}>
            <DentzySearchBar
              placeholder="Search staff by name, username, role, ID..."
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              onClear={() => setStaffSearch('')}
            />
          </div>

          <div className="ad-controls">
            <div className="ad-tabs">
              {[
                { key: 'all', label: 'All' },
                { key: 'active', label: 'Active', count: activeStaffCount },
                { key: 'inactive', label: 'Archived', count: archivedStaffCount },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  className={`ad-tab ${staffStatusFilter === tab.key ? 'ad-tab-active' : ''}`}
                  onClick={() => setStaffStatusFilter(tab.key)}
                >
                  {tab.label}
                  {tab.count !== undefined && (
                    <span className="ad-tab-count">{tab.count}</span>
                  )}
                </button>
              ))}
            </div>

            <div className="ad-controls-right">
              <div className="ad-sort">
                <span>Sort:</span>
                <select
                  value={staffSortOrder}
                  onChange={(e) => setStaffSortOrder(e.target.value)}
                  className="ad-sort-select"
                >
                  <option value="desc">Newest First</option>
                  <option value="asc">Oldest First</option>
                </select>
              </div>
              <TwentyFirstIconButton
                icon={Ico.userPlus ? Ico.userPlus(18) : (Ico.plus ? Ico.plus(18) : null)}
                title="Add Staff"
                ariaLabel="Add Staff"
                onClick={() => {
                  setCreateForm({ displayName: '', username: '', password: '', email: '', designation: defaultCreateDesignation });
                  setCreateError('');
                  setShowCreateModal(true);
                }}
                variant="primary"
                size="md"
              />
            </div>
          </div>

          <div className="ad-divider" />

          <div className="ad-content">
            {loadingStaff ? (
              <StaffRowSkeleton count={5} />
            ) : filteredStaff.length === 0 ? (
              <EmptyState
                compact
                variant={staffSearch.trim() ? 'search' : 'generic'}
                message={
                  staffSearch.trim()
                    ? 'No matching staff members.'
                    : staffStatusFilter === 'inactive'
                      ? 'No archived staff accounts found.'
                      : 'No staff members found.'
                }
                subtext={
                  staffSearch.trim()
                    ? 'Try adjusting your search query.'
                    : staffStatusFilter === 'inactive'
                      ? undefined
                      : 'Tap + Add Staff above to create accounts.'
                }
              />
            ) : (
              <div className="ad-user-list">
                {filteredStaff.map((s) => {
                  const isActive = s.status === 'active';
                  const editable = canManageStaff(s);
                  const selfAccount = isSelfStaff(s);
                  return (
                    <DentzyRowCard
                      key={s.id}
                      avatarText={s.displayName || 'S'}
                      avatarMuted={!isActive}
                      title={s.displayName || s.username}
                      badge={
                        <DentzyStatusPill
                          status={isActive ? 'approved' : 'archived'}
                          label={isActive ? 'Active' : 'Archived'}
                          type="account"
                        />
                      }
                      subtitle={`@${s.username}${s.email ? ` · ${s.email}` : ''}`}
                      dateIcon={Ico.clock(12)}
                      dateText={formatOrderDateTime(s.createdAt)}
                      onClick={isMobileView ? () => openEditModal(s) : undefined}
                      rightPills={
                        <>
                          {s.designation && <DentzyStatusPill label={s.designation} type="clinic" />}
                          {s.employeeId && <DentzyCaseChip caseId={`#${s.employeeId}`} />}
                          {mobileManageHint}
                        </>
                      }
                      actions={
                        isMobileView ? undefined : (
                          editable ? (
                            isActive ? (
                              <>
                                <TwentyFirstIconButton
                                  icon={Ico.pencil(14)}
                                  title="Edit Staff"
                                  ariaLabel={`Edit ${s.displayName}`}
                                  onClick={() => openEditModal(s)}
                                  size="sm"
                                  variant="soft"
                                />
                                {!selfAccount && (
                                  <>
                                    <TwentyFirstIconButton
                                      icon={Ico.power(14)}
                                      title="Deactivate Staff"
                                      ariaLabel="Deactivate"
                                      onClick={() => handleToggleStatus(s)}
                                      size="sm"
                                      variant="secondary"
                                    />
                                    <TwentyFirstIconButton
                                      icon={Ico.trash(14)}
                                      title="Archive / Deactivate Staff"
                                      ariaLabel={`Delete ${s.displayName}`}
                                      onClick={() => handleDeleteStaff(s)}
                                      size="sm"
                                      variant="danger"
                                    />
                                  </>
                                )}
                              </>
                            ) : (
                              <>
                                <TwentyFirstIconButton
                                  icon={Ico.history(14)}
                                  title="View Attendance History"
                                  ariaLabel={`Attendance history for ${s.displayName}`}
                                  onClick={() => { setSelectedStaffForHistory(s); setSubView('attendance'); }}
                                  size="sm"
                                  variant="secondary"
                                />
                                <TwentyFirstIconButton
                                  icon={Ico.pencil(14)}
                                  title="Edit / Reset Password"
                                  ariaLabel={`Edit ${s.displayName}`}
                                  onClick={() => openEditModal(s)}
                                  size="sm"
                                  variant="soft"
                                />
                                {!selfAccount && (
                                  <TwentyFirstIconButton
                                    icon={Ico.power(14)}
                                    title="Reactivate Staff"
                                    ariaLabel={`Reactivate ${s.displayName}`}
                                    onClick={() => handleToggleStatus(s)}
                                    size="sm"
                                    variant="success"
                                  />
                                )}
                              </>
                            )
                          ) : (
                            <TwentyFirstIconButton
                              icon={Ico.history(14)}
                              title="View Attendance History"
                              ariaLabel={`Attendance history for ${s.displayName}`}
                              onClick={() => { setSelectedStaffForHistory(s); setSubView('attendance'); }}
                              size="sm"
                              variant="secondary"
                            />
                          )
                        )
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── ATTENDANCE ──────────────────────────────────── */}
      {subView === 'attendance' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: hideSubNav ? '10px' : '16px', flexWrap: 'wrap', gap: '10px' }}>
            {!hideSubNav && <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1a3028' }}>Staff Attendance</h3>}
            {!selectedStaffForHistory && (
              <DentzySearchBar
                placeholder="Search staff..."
                value={attendanceSearch}
                onChange={(e) => setAttendanceSearch(e.target.value)}
                onClear={() => setAttendanceSearch('')}
                style={{ maxWidth: hideSubNav ? '100%' : '300px' }}
              />
            )}
          </div>

          {selectedStaffForHistory ? (
            <div>
              <TwentyFirstIconButton
                icon={Ico.arrowLeft ? Ico.arrowLeft(16) : null}
                title="Back to Staff List"
                ariaLabel="Back to Staff List"
                onClick={() => { setSelectedStaffForHistory(null); setAttendanceHistory([]); }}
                variant="secondary"
                size="md"
                style={{ marginBottom: '16px' }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
                <h4 style={{ margin: 0, color: '#1a3028' }}>{selectedStaffForHistory.displayName} - Attendance History</h4>
                <input type="month" value={attendanceMonth} placeholder="Select Month" data-empty={!attendanceMonth} onClick={safeShowPicker} onChange={e => setAttendanceMonth(e.target.value)}
                  style={{ ...inputStyle, width: 'auto', maxWidth: '180px', cursor: 'pointer' }} />
              </div>
              {attendanceLoading ? (
                <AttendanceRowsSkeleton count={6} />
              ) : attendanceHistory.length === 0 ? (
                <EmptyState compact variant="generic" message="No records for this month." />
              ) : (
                <div style={{ display: 'grid', gap: '8px' }}>
                  {attendanceHistory.map(a => {
                    const formattedDate = new Date(a.date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
                    return (
                      <DentzyRowCard
                        key={a.id}
                        avatarText={a.status || 'A'}
                        title={formattedDate}
                        rightPills={
                          <DentzyStatusPill
                            type={a.status === 'Present' ? 'payment' : a.status === 'Half-day' ? 'priority' : 'workflow'}
                            status={a.status === 'Present' ? 'Paid' : a.status === 'Half-day' ? 'High' : 'Cancelled'}
                            label={a.status}
                          />
                        }
                      />
                    );
                  })}
                </div>
              )}
            </div>
          ) : loadingStaff ? (
            <StaffRowSkeleton count={5} />
          ) : attendanceLoading ? (
            <AttendanceRowsSkeleton count={6} />
          ) : activeAttendanceStaff.length > 0 && filteredAttendanceStaff.length === 0 ? (
            <EmptyState compact variant="search" message="No matching staff members." />
          ) : (
            <div style={{ display: 'grid', gap: '12px' }}>
              {filteredAttendanceStaff.map(s => (
                <DentzyRowCard
                  key={s.id}
                  avatarText={s.displayName || 'S'}
                  title={s.displayName}
                  subtitle={`@${s.username}`}
                  onClick={isMobileView ? () => {
                    setAttendanceStaff(s);
                    setAttendanceDate(new Date().toISOString().slice(0, 10));
                    setAttendanceStatus('Present');
                  } : undefined}
                  rightPills={
                    isMobileView ? (
                      <>
                        {s.designation && <DentzyStatusPill label={s.designation} type="clinic" />}
                        {mobileManageHint}
                      </>
                    ) : undefined
                  }
                  actions={
                    isMobileView ? undefined : (
                      <>
                        <TwentyFirstIconButton
                          icon={Ico.calendar(14)}
                          title="Mark Attendance"
                          ariaLabel="Mark Attendance"
                          onClick={() => { setAttendanceStaff(s); setAttendanceDate(new Date().toISOString().slice(0, 10)); setAttendanceStatus('Present'); }}
                          variant="primary"
                          size="sm"
                        />
                        <TwentyFirstIconButton
                          icon={Ico.history(14)}
                          title="View Attendance History"
                          ariaLabel="View Attendance History"
                          onClick={() => setSelectedStaffForHistory(s)}
                          variant="secondary"
                          size="sm"
                        />
                      </>
                    )
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── INVENTORY ──────────────────────────────────── */}
      {subView === 'inventory' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: hideSubNav ? '10px' : '16px', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', flex: 1 }}>
              {!hideSubNav && <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1a3028' }}>Inventory</h3>}
              <DentzySearchBar
                placeholder="Search inventory items..."
                value={inventorySearch}
                onChange={(e) => setInventorySearch(e.target.value)}
                onClear={() => setInventorySearch('')}
                style={{ maxWidth: hideSubNav ? '100%' : '280px' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <TwentyFirstIconButton
                icon={Ico.plus ? Ico.plus(18) : null}
                title="Add Item"
                ariaLabel="Add Item"
                onClick={() => setShowAddItem(true)}
                variant="primary"
                size="md"
              />
            </div>
          </div>

          {loadingInventory ? (
            <div className="ad-loading"><div className="ad-skeleton-list">{[1,2,3].map(i => <div key={i} className="ad-skeleton-card"/>)}</div></div>
          ) : inventory.length === 0 ? (
            <EmptyState
              compact
              variant="generic"
              message="No inventory items yet."
              subtext='Click "+ Add Item" to track materials.'
            />
          ) : filteredInventory.length === 0 ? (
            <EmptyState compact variant="search" message="No matching inventory items." />
          ) : (
            <div style={{ display: 'grid', gap: '10px' }}>
              {filteredInventory.map(item => (
                <DentzyRowCard
                  key={item.id}
                  avatarText={item.item_name}
                  title={item.item_name}
                  badge={
                    item.quantity <= item.min_stock && item.min_stock > 0 ? (
                      <DentzyStatusPill type="priority" status="urgent" label="LOW STOCK" />
                    ) : null
                  }
                  subtitle={`${item.quantity} ${item.unit}${item.min_stock > 0 ? ` (min: ${item.min_stock})` : ''}`}
                  actions={
                    <>
                      <TwentyFirstIconButton
                        icon={Ico.minus ? Ico.minus(14) : null}
                        title="Decrease Stock"
                        ariaLabel="Decrease Stock"
                        onClick={() => handleUpdateStock(item, -1)}
                        variant="secondary"
                        size="sm"
                        rounded="full"
                      />
                      <span style={{ fontWeight: 700, fontSize: '1rem', color: '#1e5038', minWidth: '28px', textAlign: 'center' }}>{item.quantity}</span>
                      <TwentyFirstIconButton
                        icon={Ico.plus ? Ico.plus(14) : null}
                        title="Increase Stock"
                        ariaLabel="Increase Stock"
                        onClick={() => handleUpdateStock(item, 1)}
                        variant="secondary"
                        size="sm"
                        rounded="full"
                      />
                      <TwentyFirstIconButton
                        icon={Ico.trash ? Ico.trash(14) : null}
                        title="Delete Item"
                        ariaLabel={`Delete ${item.item_name}`}
                        onClick={() => handleDeleteItem(item)}
                        variant="danger"
                        size="sm"
                      />
                    </>
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── METRICS / LEADERBOARD ──────────────────────── */}
      {subView === 'metrics' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: hideSubNav ? '10px' : '16px', flexWrap: 'wrap', gap: '10px' }}>
            {!hideSubNav && <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1a3028' }}>Staff Leaderboard</h3>}
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', width: isMobileView ? '100%' : undefined }}>
              <DentzySearchBar
                placeholder="Search staff..."
                value={metricsSearch}
                onChange={(e) => setMetricsSearch(e.target.value)}
                onClear={() => setMetricsSearch('')}
                style={{ maxWidth: isMobileView ? '100%' : '260px', minWidth: 0, flex: '1 1 200px' }}
              />
              <input type="month" value={metricsMonth} placeholder="Select Month" data-empty={!metricsMonth} onClick={safeShowPicker} onChange={e => setMetricsMonth(e.target.value)}
                style={{ ...inputStyle, width: 'auto', maxWidth: '180px', cursor: 'pointer' }} />
            </div>
          </div>

          {loadingMetrics ? (
            <div className="ad-loading"><div className="ad-skeleton-list">{[1,2,3].map(i => <div key={i} className="ad-skeleton-card"/>)}</div></div>
          ) : !metrics?.leaderboard?.length ? (
            <EmptyState compact variant="generic" message="No data for this month." />
          ) : rankedActiveLeaderboard.length > 0 && filteredLeaderboard.length === 0 ? (
            <EmptyState compact variant="search" message="No matching staff in leaderboard." />
          ) : (
            <div style={{ display: 'grid', gap: '12px' }}>
              {filteredLeaderboard.map((s) => (
                <DentzyRowCard
                  key={s.id}
                  avatarText={String(s._rank)}
                  title={s.displayName}
                  badge={
                    s._rank === 1 && s.casesProcessed > 0 ? (
                      <DentzyStatusPill type="priority" status="High" label="Staff of the Month" />
                    ) : null
                  }
                  subtitle={`@${s.username}${s.status !== 'active' ? ' (inactive)' : ''}`}
                  rightPills={
                    <>
                      <DentzyStatusPill type="orders" label={`${s.casesProcessed} cases`} />
                      <DentzyStatusPill type="payment" status="Paid" label={`${s.presentDays}d present`} />
                      {s.halfDays > 0 && (
                        <DentzyStatusPill type="priority" status="High" label={`${s.halfDays} half`} />
                      )}
                      {s.absentDays > 0 && (
                        <DentzyStatusPill type="workflow" status="Cancelled" label={`${s.absentDays} absent`} />
                      )}
                    </>
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── CREATE STAFF MODAL ────────────────────────── */}
      <BaseModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title="Create Staff Account"
        footer={
          <div className="ad-pay-modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
            <button className="ad-pay-btn-cancel" onClick={() => setShowCreateModal(false)}>Cancel</button>
            <button className="ad-pay-btn-confirm" onClick={handleCreateStaff} disabled={createSaving}>
              {createSaving ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        }
        maxWidth="max-w-md"
        id="create-staff-modal"
      >
        <div className="ad-pay-modal-body" style={{ padding: '4px 0' }}>
          <div className="ad-pay-form-group">
            <label>Display Name</label>
            <input type="text" placeholder="e.g. Deepak Joshi" value={createForm.displayName}
              onChange={e => setCreateForm(f => ({ ...f, displayName: e.target.value }))} />
          </div>
          <div className="ad-pay-form-group">
            <label>Email</label>
            <input type="email" placeholder="e.g. deepak@dentzy.in" value={createForm.email}
              onChange={e => setCreateForm(f => ({ ...f, email: e.target.value }))} />
          </div>
          <div className="ad-pay-form-group">
            <label>Designation</label>
            <select value={createForm.designation}
              onChange={e => setCreateForm(f => ({ ...f, designation: e.target.value }))}>
              {assignableDesignations.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div className="ad-pay-form-group">
            <label>Username</label>
            <input type="text" placeholder="e.g. deepak_tech" value={createForm.username}
              onChange={e => setCreateForm(f => ({ ...f, username: e.target.value }))} />
          </div>
          <div className="ad-pay-form-group">
            <label>Password</label>
            <input type="text" placeholder="Min 8 characters" value={createForm.password}
              onChange={e => setCreateForm(f => ({ ...f, password: e.target.value }))} />
          </div>
          {createError && <div className="ad-pay-form-error">{createError}</div>}
        </div>
      </BaseModal>

      {/* ── MARK ATTENDANCE MODAL ─────────────────────── */}
      <BaseModal
        isOpen={Boolean(attendanceStaff)}
        onClose={() => setAttendanceStaff(null)}
        title="Mark Attendance"
        subtitle={attendanceStaff ? `Marking for ${attendanceStaff.displayName}` : undefined}
        footer={
          <div className="ad-pay-modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
            <button className="ad-pay-btn-cancel" onClick={() => setAttendanceStaff(null)}>Cancel</button>
            <button className="ad-pay-btn-confirm" onClick={handleMarkAttendance} disabled={attendanceSaving}>
              {attendanceSaving ? 'Saving...' : 'Mark Attendance'}
            </button>
          </div>
        }
        maxWidth="max-w-md"
        id="mark-attendance-modal"
      >
        {attendanceStaff && (
          <div className="ad-pay-modal-body" style={{ padding: '4px 0' }}>
            <div className="ad-pay-form-group">
              <label>Date</label>
              <input type="date" value={attendanceDate} placeholder="Select Date" data-empty={!attendanceDate} onClick={safeShowPicker} onChange={e => setAttendanceDate(e.target.value)} style={{ cursor: 'pointer' }} />
            </div>
            <div className="ad-pay-form-group">
              <label>Status</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                {['Present', 'Absent', 'Half-day'].map(st => (
                  <button key={st} type="button" onClick={() => setAttendanceStatus(st)}
                    style={{
                      flex: 1, minHeight: '44px', padding: '10px', borderRadius: '8px', border: 'none', cursor: 'pointer',
                      fontWeight: 600, fontSize: '0.84rem', transition: 'all 0.2s',
                      background: attendanceStatus === st ? (st === 'Present' ? '#16a34a' : st === 'Half-day' ? '#d97706' : '#b91c1c') : '#f0f7f3',
                      color: attendanceStatus === st ? '#fff' : '#4a7060',
                    }}>
                    {st}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              style={{ ...modalActionBtnStyle, background: '#ffffff', color: '#1a3028', border: '1px solid #d4ddd8', marginTop: '6px' }}
              onClick={() => {
                const target = attendanceStaff;
                setAttendanceStaff(null);
                setSelectedStaffForHistory(target);
              }}
            >
              {Ico.history ? Ico.history(16) : null}
              <span>View Attendance History</span>
            </button>
          </div>
        )}
      </BaseModal>

      {/* ── ADD INVENTORY ITEM MODAL ──────────────────── */}
      <BaseModal
        isOpen={showAddItem}
        onClose={() => setShowAddItem(false)}
        title="Add Inventory Item"
        footer={
          <div className="ad-pay-modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
            <button className="ad-pay-btn-cancel" onClick={() => setShowAddItem(false)}>Cancel</button>
            <button className="ad-pay-btn-confirm" onClick={handleAddItem} disabled={itemFormSaving}>
              {itemFormSaving ? 'Saving...' : 'Add Item'}
            </button>
          </div>
        }
        maxWidth="max-w-md"
        id="add-inventory-modal"
      >
        <div className="ad-pay-modal-body" style={{ padding: '4px 0' }}>
          <div className="ad-pay-form-group">
            <label>Item Name</label>
            <input type="text" placeholder="e.g. Zirconia Disc 98mm" value={itemForm.item_name}
              onChange={e => setItemForm(f => ({ ...f, item_name: e.target.value }))} />
          </div>
          <div className="ad-pay-form-row">
            <div>
              <label>Quantity</label>
              <input type="number" min="0" placeholder="0" value={itemForm.quantity}
                onChange={e => setItemForm(f => ({ ...f, quantity: e.target.value }))} />
            </div>
            <div>
              <label>Unit</label>
              <input type="text" placeholder="pcs / grams / ml" value={itemForm.unit}
                onChange={e => setItemForm(f => ({ ...f, unit: e.target.value }))} />
            </div>
          </div>
          <div className="ad-pay-form-group">
            <label>Min Stock Alert</label>
            <input type="number" min="0" placeholder="0 (disabled)" value={itemForm.min_stock}
              onChange={e => setItemForm(f => ({ ...f, min_stock: e.target.value }))} />
          </div>
          {itemFormError && <div className="ad-pay-form-error">{itemFormError}</div>}
        </div>
      </BaseModal>

      {/* ── UNIFIED STAFF MEMBER MODAL (COMMON BaseModal) ─ */}
      <BaseModal
        isOpen={Boolean(editStaff)}
        onClose={() => setEditStaff(null)}
        title={editStaff ? (editStaff.displayName || editStaff.username) : 'Staff Member'}
        subtitle={editStaff ? `@${editStaff.username}${editStaff.employeeId ? ` · #${editStaff.employeeId}` : ''}` : undefined}
        footer={
          <div className="ad-pay-modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
            <button className="ad-pay-btn-cancel" onClick={() => setEditStaff(null)}>
              {editStaff && !canManageStaff(editStaff) ? 'Close' : 'Cancel'}
            </button>
            {editStaff && canManageStaff(editStaff) && (
              <button className="ad-pay-btn-confirm" onClick={handleEditStaff} disabled={editSaving}>
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            )}
          </div>
        }
        maxWidth="max-w-md"
        id="edit-staff-modal"
      >
        {editStaff && (() => {
          const isModalStaffActive = editStaff.status === 'active';
          const editable = canManageStaff(editStaff);
          const selfAccount = isSelfStaff(editStaff);
          return (
            <div className="ad-pay-modal-body" style={{ padding: '4px 0', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  border: '1px solid #d4ddd8',
                  background: '#f8faf9',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <DentzyStatusPill
                      status={isModalStaffActive ? 'approved' : 'archived'}
                      label={isModalStaffActive ? 'Active' : 'Archived'}
                      type="account"
                    />
                    {editStaff.designation && <DentzyStatusPill label={editStaff.designation} type="clinic" />}
                  </div>
                  {editStaff.employeeId && (
                    <DentzyCaseChip caseId={`#${editStaff.employeeId}`} />
                  )}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#4a7060', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {Ico.clock ? Ico.clock(13) : null}
                  <span>Created: {formatOrderDateTime(editStaff.createdAt)}</span>
                </div>
              </div>

              {editable ? (
                <div>
                  <div className="ad-pay-form-group">
                    <label>Display Name</label>
                    <input type="text" value={editForm.displayName}
                      onChange={e => setEditForm(f => ({ ...f, displayName: e.target.value }))} />
                  </div>
                  <div className="ad-pay-form-group">
                    <label>Email</label>
                    <input type="email" value={editForm.email}
                      onChange={e => setEditForm(f => ({ ...f, email: e.target.value }))} />
                  </div>
                  <div className="ad-pay-form-group" style={{ marginBottom: 0 }}>
                    <label>Designation</label>
                    <select value={editForm.designation}
                      onChange={e => setEditForm(f => ({ ...f, designation: e.target.value }))}>
                      {assignableDesignations.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </div>
                  {editError && <div className="ad-pay-form-error" style={{ marginTop: '10px' }}>{editError}</div>}
                </div>
              ) : (
                <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#f0f7f3', color: '#1e5038', fontSize: '0.84rem', fontWeight: 600 }}>
                  Executive (CEO / CTO) staff records can only be modified by CEO or CTO accounts.
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '4px', borderTop: '1px solid #e6f0eb' }}>
                <button
                  type="button"
                  style={{ ...modalActionBtnStyle, background: '#ffffff', color: '#1a3028', border: '1px solid #d4ddd8' }}
                  onClick={() => {
                    const target = editStaff;
                    setEditStaff(null);
                    setSelectedStaffForHistory(target);
                    setSubView('attendance');
                  }}
                >
                  {Ico.history ? Ico.history(16) : null}
                  <span>View Attendance History</span>
                </button>

                {editable && !selfAccount && (
                  <>
                    <button
                      type="button"
                      style={
                        isModalStaffActive
                          ? { ...modalActionBtnStyle, background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' }
                          : { ...modalActionBtnStyle, background: '#e8f5ee', color: '#1e5038', border: '1px solid #c2dcd0' }
                      }
                      onClick={() => {
                        const target = editStaff;
                        setEditStaff(null);
                        handleToggleStatus(target);
                      }}
                    >
                      {Ico.power ? Ico.power(16) : null}
                      <span>{isModalStaffActive ? 'Deactivate Staff' : 'Reactivate Staff'}</span>
                    </button>

                    {isModalStaffActive && (
                      <button
                        type="button"
                        style={{ ...modalActionBtnStyle, background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}
                        onClick={() => {
                          const target = editStaff;
                          setEditStaff(null);
                          handleDeleteStaff(target);
                        }}
                      >
                        {Ico.trash ? Ico.trash(16) : null}
                        <span>Delete Staff</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })()}
      </BaseModal>
    </div>
  );
};

export default StaffManagementView;
