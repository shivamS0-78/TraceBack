const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const sendEmail = require('../utils/sendEmail');
require('dotenv').config();
const crypto = require('crypto');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');

const signAuthToken = (user) =>
  jwt.sign(
    { id: user._id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

const formatUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  profilePicture: user.profilePicture || '',
  isTwoFactorEnabled: Boolean(user.isTwoFactorEnabled),
});

const shouldRequireEmailOtp = () =>
  process.env.REQUIRE_EMAIL_OTP !== 'false' &&
  Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASSWORD);

// Register a new user
exports.register = async (req, res) => {
  try {
    const { name, password, role = 'user' } = req.validatedBody;
    const email = req.validatedBody.email.trim().toLowerCase();

    // Extract JWT token from Authorization header to verify the requesting user's role
    const authHeader = req.headers.authorization;
    let requestingUserRole = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        requestingUserRole = decoded.role;
      } catch (error) {
        return res.status(401).json({ message: 'Invalid or expired token', code: 'INVALID_TOKEN' });
      }
    }

    // Role-based access control: Only admins can create "keeper" or "admin" accounts
    const isAdminCreatingStaff = role === 'keeper' || role === 'admin';
    if (isAdminCreatingStaff) {
      if (!requestingUserRole || requestingUserRole !== 'admin') {
        return res.status(403).json({ message: 'Only admins can create keeper or admin accounts', code: 'UNAUTHORIZED' });
      }
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      if (existingUser.isActive) {
        return res.status(400).json({ message: 'User already exists', code: 'USER_EXISTS' });
      }

      // If an unverified account has a pending OTP and email OTP is enabled, allow resending OTP
      if (shouldRequireEmailOtp() && existingUser.resetPasswordOtp) {
        const otp = crypto.randomInt(100000, 1000000).toString();
        existingUser.resetPasswordOtp = otp;
        existingUser.resetPasswordOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
        await existingUser.save();

        try {
          await sendEmail(
            email,
            'Account Verification OTP - TraceBack',
            'accountVerificationOtp',
            { name: existingUser.name, otp }
          );
        } catch (mailError) {
          console.error('Email sending failed during re-verification:', mailError.message);
          return res.status(503).json({
            message: 'Unable to send verification email. Please check email settings or try again later.',
            code: 'EMAIL_DELIVERY_FAILED',
          });
        }

        return res.status(200).json({
          message: 'Account verification OTP re-sent. Please check your email.',
          email,
          requiresVerification: true,
        });
      }

      return res.status(403).json({
        message: 'This account is deactivated. Please contact an administrator.',
        code: 'ACCOUNT_DEACTIVATED',
      });
    }

    // Admin-created keeper/admin accounts activate immediately without requiring OTP flow
    if (isAdminCreatingStaff || !shouldRequireEmailOtp()) {
      const user = new User({ name, email, password, role, isActive: true });
      await user.save();

      if (isAdminCreatingStaff) {
        return res.status(201).json({
          message: `${role.charAt(0).toUpperCase() + role.slice(1)} account created successfully.`,
          email,
          user: formatUser(user),
          requiresVerification: false,
        });
      }

      const token = signAuthToken(user);
      return res.status(201).json({
        message: 'Account created successfully.',
        authorization: `Bearer ${token}`,
        user: formatUser(user),
        requiresVerification: false,
      });
    }

    // Standard signup with Nodemailer OTP verification
    const otp = crypto.randomInt(100000, 1000000).toString();
    const user = new User({
      name,
      email,
      password,
      role,
      isActive: false,
      resetPasswordOtp: otp,
      resetPasswordOtpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    await user.save();

    try {
      await sendEmail(
        email,
        'Account Verification OTP - TraceBack',
        'accountVerificationOtp',
        { name, otp }
      );
    } catch (mailError) {
      console.error('Email sending failed during registration:', mailError.message);
      await User.findByIdAndDelete(user._id).catch(() => {});
      return res.status(503).json({
        message: 'Failed to send verification OTP email. Please verify SMTP credentials and try again.',
        code: 'EMAIL_DELIVERY_FAILED',
      });
    }

    return res.status(201).json({
      message: 'Registration initiated. Please check your email for the verification OTP.',
      email,
      requiresVerification: true,
    });
  } catch (error) {
    console.error('Registration Error:', error.message);
    res.status(500).json({ message: 'Failed to register user', code: 'SERVER_ERROR' });
  }
};

// Authenticate a user
exports.login = async (req, res) => {
  try {
    const email = req.validatedBody.email.trim().toLowerCase();
    const { password } = req.validatedBody;

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
    }

    if (!user.isActive) {
      return res.status(403).json({
        message: 'Account is inactive or not yet verified.',
        code: 'ACCOUNT_INACTIVE',
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
    }

    if (user.isTwoFactorEnabled) {
      return res.status(200).json({
        message: '2FA Required',
        requires2FA: true,
        userId: user._id,
      });
    }

    const token = signAuthToken(user);

    res.status(200).json({
      message: 'Login successful',
      authorization: `Bearer ${token}`,
      user: formatUser(user),
    });
  } catch (error) {
    console.error('Login Error:', error.message);
    res.status(500).json({ message: 'Failed to login', code: 'SERVER_ERROR' });
  }
};

// Finalize Login using 2FA token
exports.finalizeLogin2FA = async (req, res) => {
  try {
    const { userId, token } = req.validatedBody;

    const user = await User.findOne({ _id: userId, isActive: true });
    if (!user) {
      return res.status(404).json({ message: 'User not found or inactive', code: 'USER_NOT_FOUND' });
    }

    const verified = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token,
    });

    if (!verified) {
      return res.status(400).json({ message: 'Invalid 2FA token', code: 'INVALID_TOKEN' });
    }

    const jwtToken = signAuthToken(user);

    res.status(200).json({
      message: 'Login successful',
      authorization: `Bearer ${jwtToken}`,
      user: formatUser(user),
    });
  } catch (error) {
    console.error('Finalize 2FA Login Error:', error.message);
    res.status(500).json({ message: 'Failed to verify 2FA', code: 'SERVER_ERROR' });
  }
};

// Get current authenticated user
exports.getMe = async (req, res) => {
  try {
    const user = await User.findOne({ _id: req.user.id, isActive: true }).select(
      '-password -twoFactorSecret -resetPasswordOtp -resetPasswordOtpExpiresAt'
    );
    if (!user) {
      return res.status(404).json({ message: 'User not found or inactive', code: 'USER_NOT_FOUND' });
    }

    res.status(200).json({ user: formatUser(user) });
  } catch (error) {
    console.error('Get Me Error:', error.message);
    res.status(500).json({ message: 'Failed to load user session', code: 'SERVER_ERROR' });
  }
};

// Forgot Password - Generate and send OTP
exports.forgotPassword = async (req, res) => {
  try {
    const email = req.validatedBody.email.trim().toLowerCase();

    const user = await User.findOne({ email, isActive: true });
    if (!user) {
      return res.status(404).json({ message: 'No active user found with that email', code: 'USER_NOT_FOUND' });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    user.resetPasswordOtp = otp;
    user.resetPasswordOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    try {
      await sendEmail(
        email,
        'Password Reset OTP - TraceBack',
        'passwordResetOtp',
        { name: user.name, otp }
      );
    } catch (mailError) {
      console.error('Email sending failed during forgot password:', mailError.message);
      if (process.env.NODE_ENV === 'production') {
        return res.status(503).json({
          message: 'Failed to send password reset email. Please check email settings.',
          code: 'EMAIL_DELIVERY_FAILED',
        });
      }
      console.log(`[FALLBACK] OTP for ${email}: ${otp}`);
    }

    res.status(200).json({
      message: 'OTP sent to your email. Please verify to reset your password.',
      email,
    });
  } catch (error) {
    console.error('Forgot Password Error:', error.message);
    res.status(500).json({ message: 'Failed to process forgot password request', code: 'SERVER_ERROR' });
  }
};

// Verify OTP (for account activation or password reset)
exports.verifyOtp = async (req, res) => {
  try {
    const email = req.validatedBody.email.trim().toLowerCase();
    const otp = req.validatedBody.otp.trim();

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
    }

    if (!user.resetPasswordOtp || !user.resetPasswordOtpExpiresAt) {
      return res.status(400).json({ message: 'No OTP found or OTP has expired', code: 'INVALID_OTP' });
    }

    if (user.resetPasswordOtp !== otp) {
      return res.status(400).json({ message: 'Invalid OTP', code: 'INVALID_OTP' });
    }

    if (user.resetPasswordOtpExpiresAt < new Date()) {
      return res.status(400).json({ message: 'OTP has expired', code: 'EXPIRED_OTP' });
    }

    const wasInactive = !user.isActive;

    user.isActive = true;
    user.resetPasswordOtp = null;
    user.resetPasswordOtpExpiresAt = null;
    await user.save();

    if (wasInactive) {
      const token = signAuthToken(user);
      return res.status(200).json({
        message: 'OTP verified successfully. Account activated.',
        authorization: `Bearer ${token}`,
        user: formatUser(user),
      });
    }

    const resetToken = jwt.sign(
      { id: user._id.toString(), purpose: 'password_reset' },
      process.env.JWT_SECRET,
      { expiresIn: '15m' }
    );

    return res.status(200).json({
      message: 'OTP verified successfully. You may now reset your password.',
      resetToken,
    });
  } catch (error) {
    console.error('Verify OTP Error:', error.message);
    res.status(500).json({ message: 'Failed to verify OTP', code: 'SERVER_ERROR' });
  }
};

// Reset Password (requires verified resetToken from verifyOtp)
exports.resetPassword = async (req, res) => {
  try {
    const email = req.validatedBody.email.trim().toLowerCase();
    const { newPassword, resetToken } = req.validatedBody;

    let decoded;
    try {
      decoded = jwt.verify(resetToken, process.env.JWT_SECRET);
    } catch (tokenError) {
      return res.status(401).json({
        message: 'Invalid or expired password reset token. Please request a new OTP.',
        code: 'INVALID_RESET_TOKEN',
      });
    }

    if (decoded.purpose !== 'password_reset') {
      return res.status(401).json({ message: 'Invalid reset token purpose', code: 'INVALID_RESET_TOKEN' });
    }

    const user = await User.findOne({ _id: decoded.id, email, isActive: true });
    if (!user) {
      return res.status(404).json({ message: 'User not found or inactive', code: 'USER_NOT_FOUND' });
    }

    user.password = newPassword;
    await user.save();

    res.status(200).json({
      message: 'Password reset successfully. You can now log in with your new password.',
      email,
    });
  } catch (error) {
    console.error('Reset Password Error:', error.message);
    res.status(500).json({ message: 'Failed to reset password', code: 'SERVER_ERROR' });
  }
};

// Generate 2FA Secret and QR Code for a User
exports.generate2FA = async (req, res) => {
  try {
    const userId = req.user.id;

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
    }

    const secret = speakeasy.generateSecret({
      name: `TraceBack (${user.email})`,
    });

    user.twoFactorSecret = secret.base32;
    await user.save();

    QRCode.toDataURL(secret.otpauth_url, (err, data_url) => {
      if (err) {
        return res.status(500).json({ message: 'Error generating QR code', code: 'SERVER_ERROR' });
      }

      res.status(200).json({
        message: '2FA Secret generated successfully',
        secret: secret.base32,
        qrCode: data_url,
      });
    });
  } catch (error) {
    console.error('Generate 2FA Error:', error.message);
    res.status(500).json({ message: 'Failed to generate 2FA', code: 'SERVER_ERROR' });
  }
};

// Verify 2FA to enable it natively
exports.verify2FA = async (req, res) => {
  try {
    const userId = req.user.id;
    const { token } = req.validatedBody;

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found', code: 'USER_NOT_FOUND' });
    }

    if (!user.twoFactorSecret) {
      return res.status(400).json({ message: '2FA not generated yet', code: 'TWO_FACTOR_NOT_SETUP' });
    }

    const verified = speakeasy.totp.verify({
      secret: user.twoFactorSecret,
      encoding: 'base32',
      token,
    });

    if (verified) {
      user.isTwoFactorEnabled = true;
      await user.save();
      return res.status(200).json({ message: 'Two-Factor Authentication successfully enabled' });
    }
    return res.status(400).json({ message: 'Invalid 2FA token', code: 'INVALID_TOKEN' });
  } catch (error) {
    console.error('Verify 2FA Error:', error.message);
    res.status(500).json({ message: 'Failed to verify 2FA', code: 'SERVER_ERROR' });
  }
};

module.exports = exports;
