'use client';
import React from 'react';
import { Sparkles, ArrowRight } from 'lucide-react';
import { cn } from '../../lib/utils';
import { formatDoctorName } from '../../utils/format';

/**
 * DentistWelcomeBanner — Shared First-Time Onboarding Banner (PC & Mobile)
 *
 * Displays a unified, welcoming checklist for new dentists with zero orders.
 *
 * @param {object} props
 * @param {string} props.userName - Dentist's name
 * @param {function} [props.onNavigateProfile] - Action to jump to profile tab
 * @param {function} [props.onNavigateOrders] - Action to jump to orders tab
 * @param {string} [props.className]
 */
export function DentistWelcomeBanner({
  userName = 'Doctor',
  onNavigateProfile,
  onNavigateOrders,
  className,
}) {
  const stepBaseClass =
    'flex items-center gap-2.5 p-3 rounded-xl bg-white border border-[#e2ece6] text-left w-full min-h-[44px] transition-colors duration-150';
  const stepInteractiveClass =
    'cursor-pointer hover:bg-[#f8faf9] hover:border-[#1e5038]/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1e5038]/40';

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-2xl p-4 sm:p-5 mb-5',
        'bg-white border border-[#e2ece6] shadow-sm',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#e8f5ee] text-[#1e5038]">
            <Sparkles size={18} />
          </div>
          <h3 className="text-base sm:text-lg font-bold text-[#1e2824] tracking-tight m-0">
            Welcome, {formatDoctorName(userName)}!
          </h3>
        </div>
      </div>

      <p className="text-xs sm:text-sm text-[#4a7060] mb-3.5 leading-relaxed">
        Your clinical account is active. Here is how to get started with Dentzy:
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {/* Step 1 */}
        <button
          type="button"
          onClick={onNavigateProfile}
          disabled={!onNavigateProfile}
          style={{ textAlign: 'left', width: '100%' }}
          className={cn(stepBaseClass, onNavigateProfile && stepInteractiveClass)}
        >
          <div className="flex items-center justify-center w-7 h-7 rounded-full bg-[#e8f5ee] text-[#1e5038] font-bold text-xs flex-shrink-0">
            1
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-[#1e2824] flex items-center gap-1">
              <span>Complete Profile</span>
              {onNavigateProfile && <ArrowRight size={12} className="text-[#4a7060] flex-shrink-0" />}
            </div>
            <div className="text-xs text-[#4a7060] leading-snug">Clinic & contact details</div>
          </div>
        </button>

        {/* Step 2 */}
        <button
          type="button"
          onClick={onNavigateOrders}
          disabled={!onNavigateOrders}
          style={{ textAlign: 'left', width: '100%' }}
          className={cn(stepBaseClass, onNavigateOrders && stepInteractiveClass)}
        >
          <div className="flex items-center justify-center w-7 h-7 rounded-full bg-[#e8f5ee] text-[#1e5038] font-bold text-xs flex-shrink-0">
            2
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-[#1e2824] flex items-center gap-1">
              <span>Send Prescription Slip or WhatsApp Scan</span>
              {onNavigateOrders && <ArrowRight size={12} className="text-[#4a7060] flex-shrink-0" />}
            </div>
            <div className="text-xs text-[#4a7060] leading-snug">
              Hand physical slips to pickup staff or WhatsApp .stl scans (+91 9503668112)
            </div>
          </div>
        </button>

        {/* Step 3 */}
        <div className={stepBaseClass}>
          <div className="flex items-center justify-center w-7 h-7 rounded-full bg-[#e8f5ee] text-[#1e5038] font-bold text-xs flex-shrink-0">
            3
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-[#1e2824]">Track Production</div>
            <div className="text-xs text-[#4a7060] leading-snug">Live QC & dispatch stages</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default DentistWelcomeBanner;
