const { z } = require('zod');

const emailField = z.string().trim().toLowerCase().email('Invalid email address');

// Schema for user registration
const registerSchema = z.object({
  name: z.string()
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must be at most 80 characters'),
  email: emailField,
  password: z.string().min(6, 'Password must be at least 6 characters long'),
  role: z.enum(['user', 'keeper', 'admin']).optional().default('user'),
});

// Schema for user login
const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Password is required'),
});

// Schema for forgot password (email only)
const forgotPasswordSchema = z.object({
  email: emailField,
});

// Schema for verifying OTP (email and OTP)
const verifyOtpSchema = z.object({
  email: emailField,
  otp: z.string().trim().length(6, 'OTP must be 6 digits').regex(/^\d+$/, 'OTP must contain only digits'),
});

// Schema for resetting password (requires verified resetToken from verifyOtp)
const resetPasswordSchema = z.object({
  email: emailField,
  newPassword: z.string().min(6, 'New password must be at least 6 characters long'),
  resetToken: z.string().min(1, 'Reset verification token is required'),
});

// Schema for checking 2FA token
const twoFactorSchema = z.object({
  token: z.string().trim().length(6, '2FA token must be exactly 6 characters')
});

const finalizeLoginSchema = z.object({
  userId: z.string().min(1, 'User ID is required'),
  token: z.string().trim().length(6, '2FA token must be exactly 6 characters')
});

module.exports = {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyOtpSchema,
  resetPasswordSchema,
  twoFactorSchema,
  finalizeLoginSchema
};
