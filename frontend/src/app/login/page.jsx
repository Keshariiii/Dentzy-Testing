'use client';
/**
 * Login page — Public route. Redirects to dashboard if already logged in.
 * Suspense is required because child components use useSearchParams().
 */
import { useAuth } from '../../context/AuthContext';
import { useAdminAuth } from '../../admin/AdminAuthContext';
import { useStaffAuth } from '../../staff/StaffAuthContext';
import { useRouter } from 'next/navigation';
import { useEffect, Suspense } from 'react';
import ResponsiveLayout from '../../layouts/ResponsiveLayout';
import PCLogin from '../../views/pc/PCLogin';
import MobileLogin from '../../views/mobile/MobileLogin';

function LoginContent() {
  const { user, loading: userLoading } = useAuth();
  const { admin, loading: adminLoading } = useAdminAuth();
  const { staff, loading: staffLoading } = useStaffAuth();
  const router = useRouter();

  useEffect(() => {
    if (!userLoading && !adminLoading && !staffLoading) {
      if (user) router.replace('/dashboard');
      else if (admin) router.replace('/admin/dashboard');
      else if (staff) router.replace('/staff/dashboard');
    }
  }, [user, admin, staff, userLoading, adminLoading, staffLoading, router]);

  if (userLoading || adminLoading || staffLoading) {
    return <div className="dz-h-vh" style={{ display:'flex', justifyContent:'center', alignItems:'center' }}><span style={{ fontSize:'1.5rem', opacity:0.5 }}>Loading…</span></div>;
  }
  if (user || admin || staff) return null;

  return <ResponsiveLayout pcView={<PCLogin />} mobileView={<MobileLogin />} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="dz-h-vh" style={{ display:'flex', justifyContent:'center', alignItems:'center' }}><span style={{ fontSize:'1.5rem', opacity:0.5 }}>Loading…</span></div>}>
      <LoginContent />
    </Suspense>
  );
}
