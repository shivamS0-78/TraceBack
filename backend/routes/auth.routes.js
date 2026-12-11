const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { validate } = require('../middlewares/validate.middleware');
const { authenticate } = require('../middlewares/auth.middleware');
const { authRateLimiter } = require('../middlewares/rateLimit.middleware');
const {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyOtpSchema,
  resetPasswordSchema,
  twoFactorSchema,
  finalizeLoginSchema,
} = require('../schema/auth.schema');

// Register a new user
router.post(
  '/register',
  authRateLimiter,
  validate(registerSchema),
  authController.register
);

// Authenticate a user
router.post(
  '/login',
  authRateLimiter,
  validate(loginSchema),
  authController.login
);

// Finalize Login with 2FA
router.post(
  '/login/finalize',
  authRateLimiter,
  validate(finalizeLoginSchema),
  authController.finalizeLogin2FA
);

// Get current authenticated user
router.get(
  '/me',
  authenticate,
  authController.getMe
);

// Generate 2FA (Requires auth because user must be logged in to enable it)
router.get(
  '/2fa/generate',
  authenticate,
  authController.generate2FA
);

// Verify 2FA to activate it
router.post(
  '/2fa/verify',
  authenticate,
  validate(twoFactorSchema),
  authController.verify2FA
);

// Forgot Password - Send OTP
router.post(
  '/forgot-password',
  authRateLimiter,
  validate(forgotPasswordSchema),
  authController.forgotPassword
);

// Verify OTP
router.post(
  '/verify-otp',
  authRateLimiter,
  validate(verifyOtpSchema),
  authController.verifyOtp
);

// Reset Password
router.post(
  '/reset-password',
  authRateLimiter,
  validate(resetPasswordSchema),
  authController.resetPassword
);

module.exports = router;
