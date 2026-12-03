import { z } from 'zod';
import { CANONICAL_STAFF_DESIGNATIONS, isValidStaffDesignation } from '../utils/roles.js';
import { changePasswordSchema } from './auth.js';

const strongPasswordSchema = changePasswordSchema.shape.newPassword;

export const adminLoginSchema = z.object({
  username: z.string().min(1, 'Please enter username and password.').max(128, 'Username is too long (max 128 characters).'),
  password: z.string().min(1, 'Please enter username and password.').max(128, 'Password is too long (max 128 characters).'),
});

export const rejectUserSchema = z.object({
  note: z.string().max(500, 'Note must be 500 characters or less.').optional().default(''),
});

export const createOrderSchema = z.object({
  dentistId: z.string().min(1, 'Dentist is required.'),
  patientName: z.string().trim().min(1, 'Patient name is required.'),
  serviceType: z.enum(['Crown', 'Bridge', 'Denture', 'Implant', 'Veneer', 'Retainer', 'Other']).optional().default('Other'),
  priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).optional().default('Normal'),
  dueDate: z.union([z.string(), z.null()]).optional().default(null),
  amount: z.number().min(0, 'Amount cannot be negative.').optional().default(0),
  notes: z.string().max(2000, 'Notes must be 2000 characters or less.').optional().default(''),
  creditOverride: z.boolean().optional().default(false),
  teeth_data: z.union([z.string(), z.array(z.any())]).optional(),
  teeth: z.array(z.any()).optional(),
  restoration_type: z.string().optional(),
  service_category: z.string().optional(),
  is_urgent: z.union([z.boolean(), z.number()]).optional(),
  productId: z.string().optional(),
  assigned_department: z.string().optional(),
});

export const updateOrderStageSchema = z.object({
  stage: z.enum(
    ['received', 'design', 'production', 'qc', 'dispatched', 'completed'],
    { errorMap: () => ({ message: 'Invalid stage.' }) }
  ),
});

export const updatePaymentStatusSchema = z.object({
  status: z.enum(['Paid', 'Pending'], { errorMap: () => ({ message: 'Status must be Paid or Pending.' }) }),
  paymentMode: z.enum(['Cash', 'Cheque', 'UPI', 'Other', '']).optional().default(''),
  referenceNumber: z.string().max(100).optional().default(''),
  amount: z.number().min(0, 'Amount cannot be negative.').optional(),
  notes: z.string().max(500).optional().default(''),
}).superRefine((data, ctx) => {
  if (data.status === 'Paid') {
    if (data.paymentMode === 'Cheque' && (!data.referenceNumber || data.referenceNumber.trim().length < 3)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Cheque number is required (min 3 characters).', path: ['referenceNumber'] });
    }
    if (data.paymentMode === 'UPI' && (!data.referenceNumber || data.referenceNumber.trim().length < 4)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'UPI transaction / UTR number is required (min 4 characters).', path: ['referenceNumber'] });
    }
  }
});

const DESIGNATIONS = CANONICAL_STAFF_DESIGNATIONS;

export const createStaffSchema = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters.').max(50),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(100),
  displayName: z.string().trim().min(1, 'Display name is required.').max(100),
  email: z.string().email('Invalid email.').optional().or(z.literal('')).default(''),
  designation: z.string().min(1, 'Designation is required.').max(50).default('Ceramic').refine(isValidStaffDesignation, { message: 'Invalid staff designation.' }),
});

// ponytail: validate maintenance mode configuration at edge boundary with minimal overhead
export const updateMaintenanceSchema = z.object({
  enabled: z.boolean({ required_error: '"enabled" must be a boolean.' }),
  target: z.enum(['dentists', 'staff', 'both'], { errorMap: () => ({ message: 'Target must be "dentists", "staff", or "both".' }) }),
  customMessage: z.string().trim().max(500, 'Custom message must be 500 characters or less.').optional().default(''),
  estimatedTime: z.string().trim().max(150, 'Estimated time must be 150 characters or less.').optional().default(''),
  showEmergencyContact: z.boolean().optional().default(true),
});

export const paymentAmountSchema = z.object({
  amount: z.coerce.number().min(0, 'Amount must be a valid positive number.').max(10000000),
});

export const batchPaymentSchema = z.object({
  orderIds: z.array(z.string().min(1)).optional().default([]),
  paymentIds: z.array(z.string().min(1)).optional().default([]),
  status: z.enum(['Paid', 'Pending', 'Overdue']).optional().default('Paid'),
  paymentMode: z.string().max(50).optional().default(''),
  referenceNumber: z.string().max(100).optional().default(''),
  notes: z.string().max(500).optional().default(''),
});

export const editStaffSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  email: z.string().trim().max(150).refine(v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Invalid email.').optional(),
  designation: z.string().trim().min(1).max(50).refine(isValidStaffDesignation, { message: 'Invalid staff designation.' }).optional(),
  password: z.string().max(128).optional().superRefine((val, ctx) => {
    if (!val || val.trim().length === 0) return;
    const res = strongPasswordSchema.safeParse(val.trim());
    if (!res.success) {
      for (const issue of res.error.issues) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue.message });
      }
    }
  }),
});

export const attendanceSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.'),
  status: z.enum(['Present', 'Absent', 'Half-day'], { errorMap: () => ({ message: 'Status must be Present, Absent, or Half-day.' }) }),
});

export const inventoryCreateSchema = z.object({
  item_name: z.string().trim().min(1, 'Item name and unit are required.').max(120),
  unit: z.string().trim().min(1, 'Item name and unit are required.').max(30),
  quantity: z.coerce.number().int().min(0).max(1000000).optional().default(0),
  min_stock: z.coerce.number().int().min(0).max(1000000).optional().default(0),
});

export const inventoryUpdateSchema = z.object({
  item_name: z.string().trim().min(1).max(120).optional(),
  unit: z.string().trim().min(1).max(30).optional(),
  quantity: z.coerce.number().int().min(0).max(1000000).optional(),
  min_stock: z.coerce.number().int().min(0).max(1000000).optional(),
});

export { DESIGNATIONS };
