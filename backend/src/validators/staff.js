import { z } from 'zod';
import { strictEmailSchema } from './auth.js';

export const staffLoginSchema = z.object({
  username: z.string().min(1, 'Please enter username and password.').max(128, 'Username is too long (max 128 characters).'),
  password: z.string().min(1, 'Please enter username and password.').max(128, 'Password is too long (max 128 characters).'),
});

export const staffGoogleAuthSchema = z.object({
  credential: z.string().trim().min(1, 'Google credential token is required.'),
});

export const staffProfileSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required.').max(100),
  email: z.string().trim().max(150).refine(
    v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
    'Please enter a valid email address.'
  ).optional(),
  phone: z.string().trim().max(25).optional().default(''),
  dob: z.string().trim().max(30).optional().default(''),
});

export const staffEmailOtpSchema = z.object({
  email: strictEmailSchema,
});

export const staffVerifyEmailSchema = z.object({
  email: strictEmailSchema,
  otp: z.string().trim().regex(/^\d{6}$/, 'Please enter the 6-digit verification code.'),
  otpToken: z.string().trim().min(1, 'Verification session token is required.'),
});

export const staffCreateOrderSchema = z.object({
  dentistId: z.string().min(1, 'Dentist is required.'),
  patientName: z.string().trim().min(1, 'Patient name is required.').max(120, 'Patient name must be 120 characters or less.'),
  serviceType: z.enum(['Crown', 'Bridge', 'Denture', 'Implant', 'Veneer', 'Retainer', 'Other']).optional().default('Other'),
  priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).optional().default('Normal'),
  dueDate: z.union([z.string().max(40), z.null()]).optional().default(null),
  amount: z.coerce.number().finite('Amount must be a finite number.').min(0, 'Amount cannot be negative.').max(10000000, 'Amount exceeds maximum limit.').optional().default(0),
  notes: z.string().max(2000, 'Notes must be 2000 characters or less.').optional().default(''),
  teeth_data: z.union([z.string().max(4000, 'Teeth data is too large.'), z.array(z.any()).max(64, 'Too many teeth entries.')]).optional(),
  teeth: z.array(z.any()).max(64, 'Too many teeth entries.').optional(),
  restoration_type: z.string().max(100).optional(),
  service_category: z.string().max(100).optional(),
  is_urgent: z.union([z.boolean(), z.number()]).optional(),
  productId: z.string().max(60).optional(),
  assigned_department: z.string().max(50).optional(),
  assigned_staff_id: z.string().trim().max(100).optional().nullable(),
});

export const staffUpdateOrderSchema = z.object({
  status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
  priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).optional(),
  dueDate: z.union([z.string().max(40), z.null()]).optional(),
  notes: z.string().max(2000).optional(),
}).strict();

export const staffPaymentUpdateSchema = z.object({
  status: z.enum(['Pending', 'Paid', 'Overdue', 'Cancelled']),
  paymentMode: z.string().max(50).optional(),
  referenceNumber: z.string().max(100).optional(),
});

export const staffDeliveryStatusSchema = z.object({
  status: z.enum(['in_progress', 'dispatched', 'completed']),
  notes: z.string().max(1000).optional(),
});
