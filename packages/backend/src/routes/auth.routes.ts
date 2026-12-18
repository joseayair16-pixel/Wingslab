import { UserRole } from '@prisma/client';
import { businessPrincipalAllowed } from '../config/single-restaurant';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import bcryptjs from 'bcryptjs';

import crypto from 'node:crypto';
import { prisma } from '../config/database';
import { getRedis } from '../config/redis';
import { localOtpSimulationAllowed } from '../config/env';
import { isEmailConfigured, sendOtpEmail } from '../services/email.service';
import { createAccountSession, insertAccountSession, rotateAccountSessionPrepared, revokeAccountSession } from '../services/account-session.service';
import { revokeAllSessionsForUser } from '../services/session-revocation.service';
import { isMexicanLocalPhone, normalizeStoredMexicanPhone } from '../utils/mexican-phone';
import {
  FirebaseAuthNotConfiguredError,
  FirebaseAuthTimeoutError,
  isFirebaseAuthConfigured,
  verifyFirebasePhoneToken,
} from '../services/firebase-auth.service';
import { logger } from '../utils/logger';
import { authenticate, authorize } from '../middleware/auth';

const EMAIL_OTP_TTL_SECONDS = 300;
const EMAIL_OTP_MAX_ATTEMPTS = 5;
const EMAIL_OTP_STARTS_PER_HOUR = 5;
const SMS_OTP_STARTS_PER_HOUR = 5;
const SMS_OTP_CONFIRM_ATTEMPTS = 5;
const SMS_OTP_START_TTL_SECONDS = 10 * 60;
const EMAIL_OTP_HMAC_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const CUSTOMER_MINIMUM_AGE = 12;

type CalendarDateParts = { year: number; month: number; day: number };

function getMexicoCalendarDate(date = new Date()): CalendarDateParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const getPart = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);

  return { year: getPart('year'), month: getPart('month'), day: getPart('day') };
}

function parseCalendarDate(value?: string): CalendarDateParts | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;

  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(5, 7)),
    day: Number(value.slice(8, 10)),
  };
}

function isEligibleCustomerBirthDate(value?: string): boolean {
  const birthDate = parseCalendarDate(value);
  if (!birthDate) return false;

  const today = getMexicoCalendarDate();
  const latestYear = today.year - CUSTOMER_MINIMUM_AGE;
  const latestDay = Math.min(today.day, new Date(Date.UTC(latestYear, today.month, 0)).getUTCDate());
  return birthDate.year < latestYear || (birthDate.year === latestYear && (
    birthDate.month < today.month || (birthDate.month === today.month && birthDate.day <= latestDay)
  ));
}

function invalidBirthDate(reply: FastifyReply) {
  return reply.status(400).send({
    success: false,
    error: {
      code: 'INVALID_DATE_OF_BIRTH',
      message: 'Para crear una cuenta necesitas tener al menos 12 años.',
    },
  });
}

// Los dominios sintéticos no representan un correo de contacto utilizable.
function isRealEmail(email?: string | null): boolean {
  if (!email || !email.includes('@')) return false;
  const domain = email.split('@').pop()?.toLowerCase() || '';
  return !(domain === 'sadel.local' || domain.endsWith('.invalid') || domain.endsWith('.test') || domain.endsWith('.local'));
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function getPhoneLookupCandidates(phone: string): string[] {
  const normalizedPhone = normalizePhone(phone);

  return Array.from(
    new Set([
      phone.trim(),
      normalizedPhone,
      `+52${normalizedPhone}`,
      `+521${normalizedPhone}`,
    ].filter(Boolean))
  );
}

function hashEmailOtpChallengeId(challengeId: string): string {
  return crypto.createHash('sha256').update(challengeId).digest('hex');
}

function getEmailOtpChallengeKey(challengeId: string): string {
  return `email_otp:challenge:${hashEmailOtpChallengeId(challengeId)}`;
}

function getEmailOtpActiveKey(phone: string, intent: 'register' | 'recovery'): string {
  const hash = crypto.createHash('sha256').update(`${intent}:${phone}`).digest('hex');
  return `email_otp:active:${hash}`;
}

function getEmailOtpStartsKey(phone: string): string {
  const hash = crypto.createHash('sha256').update(phone).digest('hex');
  return `email_otp:starts:${hash}`;
}

function getSmsOtpStartsKey(phone: string): string {
  const hash = crypto.createHash('sha256').update(phone).digest('hex');
  return `firebase_sms:starts:${hash}`;
}

function getSmsOtpStartKey(jti: string): string {
  const hash = crypto.createHash('sha256').update(jti).digest('hex');
  return `firebase_sms:start:${hash}`;
}

function getSmsOtpAttemptsKey(jti: string): string {
  const hash = crypto.createHash('sha256').update(jti).digest('hex');
  return `firebase_sms:attempts:${hash}`;
}

// Never log a full phone number: it is personal data and the logs are
// shipped to the host. The last four digits are enough to correlate support
// requests without exposing the number.
function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 4 ? `••••••${digits.slice(-4)}` : '••••';
}

function hashEmailOtp(challengeId: string, code: string): string {
  return crypto.createHmac('sha256', EMAIL_OTP_HMAC_SECRET).update(`${challengeId}:${code}`).digest('hex');
}

export function passwordResetVersion(userId: string, password: string): string {
  return crypto.createHmac('sha256', EMAIL_OTP_HMAC_SECRET)
    .update('password-reset-version\0').update(userId).update('\0').update(password).digest('hex');
}

function emailOtpCodesMatch(challengeId: string, code: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashEmailOtp(challengeId, code), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function maskEmail(email: string): string {
  const [localPart, domain] = email.split('@');
  if (!localPart || !domain) return email;
  const visible = localPart.length > 2 ? localPart.slice(0, 2) : localPart.slice(0, 1);
  return `${visible}${'•'.repeat(Math.max(2, localPart.length - visible.length))}@${domain}`;
}

type EmailOtpChallenge = {
  status: 'pending' | 'exchanged';
  intent: 'register' | 'recovery';
  phone: string;
  email: string;
  codeHash: string;
  attempts: number;
  name?: string;
  lastName?: string;
  dateOfBirth?: string;
  userId?: string;
  grantToken?: string;
};

function isPasswordHash(password: string): boolean {
  return /^\$2[aby]\$\d{2}\$/.test(password);
}

const loginSchema = z.object({
  phone: z
    .string()
    .min(8, 'El telefono es obligatorio.')
    .transform(normalizePhone)
    .refine((value) => value.length === 10, 'El telefono debe tener 10 digitos.'),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128),
});

const customerLoginSchema = z.object({
  phone: z.string().regex(/^\d{10}$/, 'Ingresa un teléfono de 10 dígitos.'),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128),
});

async function authenticateUserByRole(params: {
  phone: string;
  password: string;
  role: UserRole;
}) {
  const user = await prisma.user.findFirst({
    where: params.role === UserRole.CUSTOMER
      ? { phoneNormalized: normalizePhone(params.phone), role: params.role }
      : {
          phone: { in: getPhoneLookupCandidates(params.phone) },
          role: params.role,
        },
  });

  if (!user || !await businessPrincipalAllowed(prisma, { sub: user.id, role: user.role })) {
    return { error: 'INVALID_CREDENTIALS' as const };
  }

  let passwordMatches: boolean;
  if (isPasswordHash(user.password)) {
    passwordMatches = await bcryptjs.compare(params.password, user.password);
  } else {
    // Legacy plaintext fallback – auto-upgrade on success
    passwordMatches = user.password === params.password;
    if (passwordMatches) {
      const hashed = await bcryptjs.hash(params.password, 12);
      const upgraded = await prisma.user.updateMany({
        where: { id: user.id, password: user.password },
        data: { password: hashed },
      });
      if (upgraded.count !== 1) return { error: 'INVALID_CREDENTIALS' as const };
      user.password = hashed;
    }
  }

  if (!passwordMatches) {
    return { error: 'INVALID_CREDENTIALS' as const };
  }

  return { user };
}

export async function registerAuthRoutes(fastify: FastifyInstance): Promise<void> {
  const retiredVerificationPaths = new Set([
    '/auth/email-otp/iniciar',
    '/auth/email-otp/confirmar',
  ]);
  fastify.addHook('preHandler', async (request, reply) => {
    const path = request.raw.url?.split('?')[0];
    if (request.method !== 'POST' || !path || !retiredVerificationPaths.has(path)) return;
    return reply.status(410).send({
      success: false,
      error: {
        code: 'AUTH_SMS_REQUIRED',
        message: 'La verificación por correo ya no está disponible. Usa SMS.',
      },
    });
  });

  const smsOtpStartSchema = z.object({
    phone: z.string().refine(isMexicanLocalPhone, 'Ingresa un teléfono mexicano de 10 dígitos.'),
    intent: z.enum(['register', 'recovery']),
    email: z.string().email('Correo inválido.').optional(),
    name: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres.').optional(),
    lastName: z.string().trim().min(2, 'Los apellidos deben tener al menos 2 caracteres.').optional(),
    dateOfBirth: z.string().refine((value) => parseCalendarDate(value) !== null, 'Fecha de nacimiento inválida.').optional(),
  });

  fastify.post(
    '/auth/sms-otp/iniciar',
    // The real per-user limiter is the per-phone counter below (5/hour). This
    // per-IP limit only stops a single host from mass-enumerating numbers; it
    // must stay loose enough for shared NAT/CGNAT connections.
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const parsed = smsOtpStartSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_PAYLOAD', message: parsed.error.issues[0]?.message || 'Datos inválidos.' },
        });
      }
      if (!isFirebaseAuthConfigured()) {
        return reply.status(503).send({
          success: false,
          error: { code: 'SMS_VERIFICATION_UNAVAILABLE', message: 'La verificación por SMS no está configurada.' },
        });
      }

      const phone = parsed.data.phone;
      const email = parsed.data.email ? normalizeEmail(parsed.data.email) : undefined;
      let userId: string | undefined;
      if (parsed.data.intent === 'register') {
        if (!parsed.data.name?.trim() || !parsed.data.lastName?.trim() || !parsed.data.dateOfBirth) {
          return reply.status(400).send({
            success: false,
            error: { code: 'INVALID_PAYLOAD', message: 'Completa tus datos de registro antes de verificar el teléfono.' },
          });
        }
        if (!isEligibleCustomerBirthDate(parsed.data.dateOfBirth)) return invalidBirthDate(reply);

        const existingPhone = await prisma.user.findFirst({
          where: { phoneNormalized: phone, role: UserRole.CUSTOMER },
          select: { id: true },
        });
        if (existingPhone) {
          return reply.status(409).send({
            success: false,
            error: { code: 'PHONE_ALREADY_REGISTERED', message: 'Este teléfono ya tiene una cuenta. Inicia sesión o recupera tu contraseña.' },
          });
        }
        if (email) {
          const existingEmail = await prisma.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            select: { id: true },
          });
          if (existingEmail) {
            return reply.status(409).send({
              success: false,
              error: { code: 'EMAIL_ALREADY_REGISTERED', message: 'Este correo ya tiene una cuenta registrada.' },
            });
          }
        }
      } else {
        const existingUser = await prisma.user.findFirst({
          where: { phoneNormalized: phone, role: UserRole.CUSTOMER },
          select: { id: true },
        });
        if (!existingUser) {
          return reply.status(404).send({
            success: false,
            error: { code: 'USER_NOT_FOUND', message: 'No existe una cuenta con ese teléfono.' },
          });
        }
        userId = existingUser.id;
      }

      const redis = getRedis();
      const startsKey = getSmsOtpStartsKey(phone);
      const starts = await redis.incr(startsKey);
      if (starts === 1) await redis.expire(startsKey, 60 * 60);
      if (starts > SMS_OTP_STARTS_PER_HOUR) {
        await redis.decr(startsKey);
        logger.warn('SMS OTP start limited by phone', {
          phone: maskPhone(phone),
          intent: parsed.data.intent,
        });
        return reply.status(429).send({
          success: false,
          error: { code: 'SMS_OTP_LIMIT', message: 'Alcanzaste el límite de códigos. Intenta de nuevo más tarde.' },
        });
      }

      const verificationToken = await reply.jwtSign({
        purpose: 'firebase_sms_start',
        jti: crypto.randomUUID(),
        intent: parsed.data.intent,
        phone,
        ...(parsed.data.intent === 'register'
          ? {
              email,
              name: parsed.data.name?.trim(),
              lastName: parsed.data.lastName?.trim(),
              dateOfBirth: parsed.data.dateOfBirth,
            }
          : { userId }),
      }, { expiresIn: '10m' });

      return reply.send({
        success: true,
        data: { verificationToken, expiresInSeconds: 300 },
      });
    },
  );

  fastify.post(
    '/auth/sms-otp/confirmar',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const parsed = z.object({
        verificationToken: z.string().min(1).max(8192),
        firebaseIdToken: z.string().min(1).max(8192),
      }).safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_PAYLOAD', message: 'La verificación SMS es inválida. Iníciala de nuevo.' },
        });
      }

      type SmsStartClaims = {
        purpose?: string;
        jti?: string;
        intent?: 'register' | 'recovery';
        phone?: string;
        email?: string;
        name?: string;
        lastName?: string;
        dateOfBirth?: string;
        userId?: string;
      };
      let claims: SmsStartClaims;
      try {
        claims = fastify.jwt.verify<SmsStartClaims>(parsed.data.verificationToken);
      } catch {
        return reply.status(401).send({
          success: false,
          error: { code: 'SMS_VERIFICATION_EXPIRED', message: 'La verificación venció. Inicia de nuevo.' },
        });
      }
      if (
        claims.purpose !== 'firebase_sms_start' ||
        (claims.intent !== 'register' && claims.intent !== 'recovery') ||
        !claims.phone ||
        !isMexicanLocalPhone(claims.phone) ||
        typeof claims.jti !== 'string' ||
        claims.jti.length < 16
      ) {
        return reply.status(401).send({
          success: false,
          error: { code: 'SMS_VERIFICATION_INVALID', message: 'La verificación SMS es inválida.' },
        });
      }

      // Bound the confirmation attempts per start token so a leaked token
      // cannot be used to hammer the endpoint.
      const redis = getRedis();
      const attemptsKey = getSmsOtpAttemptsKey(claims.jti);
      const attempts = await redis.incr(attemptsKey);
      if (attempts === 1) await redis.expire(attemptsKey, SMS_OTP_START_TTL_SECONDS);
      if (attempts > SMS_OTP_CONFIRM_ATTEMPTS) {
        logger.warn('SMS OTP confirmation limited by token', {
          phone: maskPhone(claims.phone),
          intent: claims.intent,
        });
        return reply.status(429).send({
          success: false,
          error: { code: 'SMS_OTP_LIMIT', message: 'Demasiados intentos. Solicita un código nuevo.' },
        });
      }

      let firebaseIdentity;
      try {
        firebaseIdentity = await verifyFirebasePhoneToken(parsed.data.firebaseIdToken);
      } catch (error) {
        if (error instanceof FirebaseAuthNotConfiguredError) {
          return reply.status(503).send({
            success: false,
            error: { code: 'SMS_VERIFICATION_UNAVAILABLE', message: 'La verificación por SMS no está configurada.' },
          });
        }
        if (error instanceof FirebaseAuthTimeoutError) {
          // A provider outage is not a failed attempt by the user.
          await redis.decr(attemptsKey);
          logger.warn('Firebase phone token verification timed out', {
            phone: maskPhone(claims.phone),
          });
          return reply.status(503).send({
            success: false,
            error: { code: 'SMS_VERIFICATION_PROVIDER_TIMEOUT', message: 'El servicio de SMS no respondió. Intenta de nuevo.' },
          });
        }
        // A provider outage is not a failed attempt by the user.
        await redis.decr(attemptsKey);
        logger.warn('Firebase phone token verification failed', {
          phone: maskPhone(claims.phone),
        });
        return reply.status(503).send({
          success: false,
          error: { code: 'SMS_VERIFICATION_PROVIDER_ERROR', message: 'No se pudo confirmar el código SMS. Intenta de nuevo.' },
        });
      }

      const now = Math.floor(Date.now() / 1000);
      const verifiedPhone = firebaseIdentity ? normalizeStoredMexicanPhone(firebaseIdentity.phoneNumber) : null;
      if (
        !firebaseIdentity ||
        verifiedPhone !== claims.phone ||
        firebaseIdentity.authTime > now + 60 ||
        now - firebaseIdentity.authTime > 5 * 60 ||
        firebaseIdentity.expiresAt <= now
      ) {
        return reply.status(401).send({
          success: false,
          error: { code: 'INVALID_FIREBASE_TOKEN', message: 'El código SMS es inválido o venció.' },
        });
      }

      // A start token is a one-shot capability: consume it before issuing any
      // grant so a leaked token cannot be reused with a different SMS proof.
      const startKey = getSmsOtpStartKey(claims.jti);
      const startFirstUse = await redis.set(startKey, '1', 'EX', SMS_OTP_START_TTL_SECONDS, 'NX');
      if (!startFirstUse) {
        return reply.status(409).send({
          success: false,
          error: { code: 'SMS_VERIFICATION_ALREADY_USED', message: 'Esta verificación ya se utilizó. Solicita un código nuevo.' },
        });
      }

      let grantToken: string;
      if (claims.intent === 'register') {
        if (!claims.name || !claims.lastName || !isEligibleCustomerBirthDate(claims.dateOfBirth)) {
          return reply.status(400).send({
            success: false,
            error: { code: 'INVALID_REGISTRATION_DATA', message: 'Los datos de registro son inválidos. Inicia de nuevo.' },
          });
        }
        const existingUser = await prisma.user.findFirst({
          where: { phoneNormalized: claims.phone, role: UserRole.CUSTOMER },
          select: { id: true },
        });
        if (existingUser) {
          return reply.status(409).send({
            success: false,
            error: { code: 'PHONE_ALREADY_REGISTERED', message: 'Este teléfono ya tiene una cuenta. Inicia sesión o recupera tu contraseña.' },
          });
        }
        grantToken = await reply.jwtSign({
          phone: claims.phone,
          email: claims.email ? normalizeEmail(claims.email) : undefined,
          name: claims.name,
          lastName: claims.lastName,
          dateOfBirth: claims.dateOfBirth,
          verification: 'firebase_sms',
          intent: 'register_confirm',
        }, { expiresIn: '15m' });
      } else {
        let existingUser;
        try {
          existingUser = await prisma.user.findFirst({
            where: { phoneNormalized: claims.phone, role: UserRole.CUSTOMER },
            select: { id: true, phone: true, password: true },
          });
        } catch {
          return reply.status(503).send({
            success: false,
            error: { code: 'RECOVERY_UNAVAILABLE', message: 'No se pudo completar la recuperación. Intenta de nuevo.' },
          });
        }
        if (!existingUser || (claims.userId && claims.userId !== existingUser.id)) {
          return reply.status(404).send({
            success: false,
            error: { code: 'USER_NOT_FOUND', message: 'No existe una cuenta recuperable con ese teléfono.' },
          });
        }
        grantToken = await reply.jwtSign({
          sub: existingUser.id,
          phone: existingUser.phone,
          verification: 'firebase_sms',
          intent: 'password_reset',
          credentialVersion: passwordResetVersion(existingUser.id, existingUser.password),
        }, { expiresIn: '15m' });
      }

      const proofHash = crypto.createHash('sha256').update(parsed.data.firebaseIdToken).digest('hex');
      const proofTtl = Math.max(1, Math.min(5 * 60, firebaseIdentity.authTime + 5 * 60 - now));
      const proofFirstUse = await redis.set(`firebase_sms:proof:${proofHash}`, '1', 'EX', proofTtl, 'NX');
      if (!proofFirstUse) {
        return reply.status(409).send({
          success: false,
          error: { code: 'SMS_VERIFICATION_ALREADY_USED', message: 'Este código ya se utilizó. Solicita uno nuevo.' },
        });
      }

      return reply.send({
        success: true,
        data: claims.intent === 'register' ? { registerToken: grantToken } : { resetToken: grantToken },
      });
    },
  );

  const emailOtpStartSchema = z.object({
    phone: z.string().refine(isMexicanLocalPhone, 'Ingresa un teléfono de 10 dígitos.'),
    intent: z.enum(['register', 'recovery']),
    email: z.string().email('Correo inválido.').optional(),
    name: z.string().min(2, 'El nombre debe tener al menos 2 caracteres.').optional(),
    lastName: z.string().min(2, 'Los apellidos deben tener al menos 2 caracteres.').optional(),
    dateOfBirth: z.string().refine((value) => parseCalendarDate(value) !== null, 'Fecha de nacimiento inválida.').optional(),
  });

  fastify.post(
    '/auth/email-otp/iniciar',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const parsed = emailOtpStartSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_PAYLOAD', message: parsed.error.issues[0]?.message || 'Datos inválidos.' },
        });
      }

      let email = parsed.data.email ? normalizeEmail(parsed.data.email) : '';
      let userId: string | undefined;

      if (parsed.data.intent === 'register') {
        if (!email || !parsed.data.name?.trim() || !parsed.data.lastName?.trim() || !parsed.data.dateOfBirth) {
          return reply.status(400).send({
            success: false,
            error: { code: 'INVALID_PAYLOAD', message: 'Completa tus datos de registro para verificar tu correo.' },
          });
        }

        if (!isEligibleCustomerBirthDate(parsed.data.dateOfBirth)) return invalidBirthDate(reply);

        const existingPhone = await prisma.user.findFirst({
          where: { phoneNormalized: parsed.data.phone, role: UserRole.CUSTOMER },
          select: { id: true },
        });
        if (existingPhone) {
          return reply.status(409).send({
            success: false,
            error: { code: 'PHONE_ALREADY_REGISTERED', message: 'Este teléfono ya tiene una cuenta. Inicia sesión o recupera tu contraseña.' },
          });
        }

        const existingEmail = await prisma.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' } },
          select: { id: true },
        });
        if (existingEmail) {
          return reply.status(409).send({
            success: false,
            error: { code: 'EMAIL_ALREADY_REGISTERED', message: 'Este correo ya tiene una cuenta registrada.' },
          });
        }
      } else {
        const existingUser = await prisma.user.findFirst({
          where: { phoneNormalized: parsed.data.phone, role: UserRole.CUSTOMER },
          select: { id: true, phone: true, phoneNormalized: true, email: true },
        });
        if (!existingUser) {
          return reply.status(404).send({
            success: false,
            error: { code: 'USER_NOT_FOUND', message: 'No existe una cuenta con ese teléfono.' },
          });
        }
        if (!existingUser.email || !isRealEmail(existingUser.email)) {
          return reply.status(409).send({
            success: false,
            error: { code: 'EMAIL_NOT_AVAILABLE', message: 'Esta cuenta no tiene un correo de recuperación. Usa SMS para verificar tu número.' },
          });
        }
        email = normalizeEmail(existingUser.email);
        userId = existingUser.id;
      }

      const redis = getRedis();
      const startsKey = getEmailOtpStartsKey(parsed.data.phone);
      const starts = await redis.incr(startsKey);
      if (starts === 1) await redis.expire(startsKey, 60 * 60);
      if (starts > EMAIL_OTP_STARTS_PER_HOUR) {
        await redis.decr(startsKey);
        return reply.status(429).send({
          success: false,
          error: { code: 'EMAIL_OTP_LIMIT', message: 'Alcanzaste el límite de códigos. Intenta de nuevo más tarde.' },
        });
      }

      const challengeId = crypto.randomBytes(32).toString('base64url');
      const code = crypto.randomInt(100000, 1000000).toString();
      const challengeKey = getEmailOtpChallengeKey(challengeId);
      const activeKey = getEmailOtpActiveKey(parsed.data.phone, parsed.data.intent);
      const challenge: EmailOtpChallenge = {
        status: 'pending',
        intent: parsed.data.intent,
        phone: parsed.data.phone,
        email,
        codeHash: hashEmailOtp(challengeId, code),
        attempts: 0,
        ...(parsed.data.intent === 'register'
          ? {
              name: parsed.data.name?.trim(),
              lastName: parsed.data.lastName?.trim(),
              dateOfBirth: parsed.data.dateOfBirth,
            }
          : { userId }),
      };

      await redis.set(challengeKey, JSON.stringify(challenge), 'EX', EMAIL_OTP_TTL_SECONDS);
      await redis.set(activeKey, hashEmailOtpChallengeId(challengeId), 'EX', EMAIL_OTP_TTL_SECONDS);

      let delivered = false;
      let mockCode: string | undefined;
      if (isEmailConfigured()) {
        delivered = (await sendOtpEmail(email, code)).ok;
      } else if (localOtpSimulationAllowed()) {
        delivered = true;
        mockCode = code;
        console.log(`[OTP SIMULATOR] Email OTP generado (${parsed.data.intent}).`);
      }

      if (!delivered) {
        await redis.del(challengeKey, activeKey);
        return reply.status(503).send({
          success: false,
          error: { code: 'EMAIL_DELIVERY_UNAVAILABLE', message: 'No se pudo enviar el código por correo. Intenta por SMS.' },
        });
      }

      return reply.send({
        success: true,
        data: {
          challengeId,
          channel: 'email',
          maskedEmail: maskEmail(email),
          expiresInSeconds: EMAIL_OTP_TTL_SECONDS,
          ...(mockCode ? { mockCode } : {}),
        },
      });
    },
  );

  fastify.post(
    '/auth/email-otp/confirmar',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const parsed = z.object({
        challengeId: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'La verificación venció. Iníciala de nuevo.'),
        code: z.string().regex(/^\d{6}$/, 'Ingresa el código de 6 dígitos.'),
      }).safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_PAYLOAD', message: parsed.error.issues[0]?.message || 'Solicitud inválida.' },
        });
      }

      const redis = getRedis();
      const challengeKey = getEmailOtpChallengeKey(parsed.data.challengeId);
      const raw = await redis.get(challengeKey);
      if (!raw) {
        return reply.status(410).send({
          success: false,
          error: { code: 'EMAIL_OTP_EXPIRED', message: 'El código venció. Solicita uno nuevo.' },
        });
      }

      let challenge: EmailOtpChallenge;
      try {
        challenge = JSON.parse(raw);
      } catch {
        await redis.del(challengeKey);
        return reply.status(410).send({
          success: false,
          error: { code: 'EMAIL_OTP_EXPIRED', message: 'El código venció. Solicita uno nuevo.' },
        });
      }

      const activeKey = getEmailOtpActiveKey(challenge.phone, challenge.intent);
      const challengeIdHash = hashEmailOtpChallengeId(parsed.data.challengeId);
      if (await redis.get(activeKey) !== challengeIdHash) {
        return reply.status(410).send({
          success: false,
          error: { code: 'EMAIL_OTP_EXPIRED', message: 'Solicitaste un código más reciente. Usa el último que recibiste.' },
        });
      }

      if (challenge.status === 'exchanged' && challenge.grantToken) {
        return reply.send({
          success: true,
          data: challenge.intent === 'register'
            ? { registerToken: challenge.grantToken }
            : { resetToken: challenge.grantToken },
        });
      }

      if (!emailOtpCodesMatch(parsed.data.challengeId, parsed.data.code, challenge.codeHash)) {
        challenge.attempts += 1;
        const remainingTtl = Math.max(await redis.ttl(challengeKey), 1);
        if (challenge.attempts >= EMAIL_OTP_MAX_ATTEMPTS) {
          await redis.del(challengeKey, activeKey);
          return reply.status(429).send({
            success: false,
            error: { code: 'EMAIL_OTP_TOO_MANY_ATTEMPTS', message: 'Demasiados intentos. Solicita un código nuevo.' },
          });
        }
        await redis.set(challengeKey, JSON.stringify(challenge), 'EX', remainingTtl);
        return reply.status(400).send({
          success: false,
          error: { code: 'INVALID_EMAIL_OTP', message: 'El código es incorrecto o venció.' },
        });
      }

      let grantToken: string;
      if (challenge.intent === 'register') {
        grantToken = await reply.jwtSign({
          phone: challenge.phone,
          email: challenge.email,
          name: challenge.name,
          lastName: challenge.lastName,
          dateOfBirth: challenge.dateOfBirth,
          verification: 'email',
          intent: 'register_confirm',
        }, { expiresIn: '15m' });
      } else {
        const currentUser = challenge.userId
          ? await prisma.user.findUnique({
              where: { id: challenge.userId },
              select: { id: true, phone: true, phoneNormalized: true, email: true, role: true },
            })
          : null;
        if (
          !currentUser ||
          currentUser.role !== UserRole.CUSTOMER ||
          currentUser.phoneNormalized !== challenge.phone ||
          currentUser.email?.trim().toLowerCase() !== challenge.email
        ) {
          return reply.status(410).send({
            success: false,
            error: { code: 'EMAIL_OTP_EXPIRED', message: 'Los datos de la cuenta cambiaron. Inicia de nuevo la recuperación.' },
          });
        }
        grantToken = await reply.jwtSign({
          sub: currentUser.id,
          phone: currentUser.phone,
          verification: 'email',
          intent: 'password_reset',
        }, { expiresIn: '15m' });
      }

      const remainingTtl = await redis.ttl(challengeKey);
      if (remainingTtl <= 0) {
        return reply.status(410).send({
          success: false,
          error: { code: 'EMAIL_OTP_EXPIRED', message: 'El código venció. Solicita uno nuevo.' },
        });
      }
      await redis.set(
        challengeKey,
        JSON.stringify({ ...challenge, status: 'exchanged', grantToken }),
        'EX',
        remainingTtl,
      );

      return reply.send({
        success: true,
        data: challenge.intent === 'register' ? { registerToken: grantToken } : { resetToken: grantToken },
      });
    },
  );

  // Legacy OTP routes remain retired; verification now uses SMS.
  const retiredOtpResponse = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.status(410).send({
      success: false,
      error: {
        code: 'AUTH_SMS_REQUIRED',
        message: 'Actualiza la aplicación para verificar tu teléfono por SMS.',
      },
    });
  fastify.post('/auth/enviar-codigo', retiredOtpResponse);
  fastify.post('/auth/verificar-codigo', retiredOtpResponse);

  fastify.get('/auth/perfil', {
    preHandler: [authenticate, authorize(Object.values(UserRole))],
  }, async (request, reply) => {
    const payload = request.user as { sub: string };
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        name: true,
        lastName: true,
        phone: true,
        email: true,
        role: true,
        region: true,
        status: true,
        profilePhoto: true,
        createdAt: true,
        dateOfBirth: true,
      },
    });

    if (!user) {
      return reply.status(404).send({
        success: false,
        error: {
          code: 'USER_NOT_FOUND',
          message: 'No se encontro el usuario.',
        },
      });
    }

    // The authentication middleware caches status; use this fresh profile
    // lookup as well so a recently disabled account cannot read its profile.
    if (user.status === 'INACTIVE') {
      return reply.status(403).send({
        success: false,
        error: {
          code: 'ACCOUNT_DISABLED',
          message: 'Tu cuenta no se encuentra activa. Contacta al administrador.',
        },
      });
    }

    return reply.send({
      success: true,
      data: user,
    });
  });

  // Availability checks are retired; registration validates both values when
  // starting the selected email verification flow.
  fastify.post('/auth/check-phone', retiredOtpResponse);
  fastify.post('/auth/check-email', retiredOtpResponse);

  fastify.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const parsed = customerLoginSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: parsed.error.issues[0]?.message || 'Datos invalidos.',
        },
      });
    }

    let result;
    try {
      result = await authenticateUserByRole({
        phone: parsed.data.phone,
        password: parsed.data.password,
        role: UserRole.CUSTOMER,
      });
    } catch {
      return reply.status(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } });
    }

    if ('error' in result) {
      const statusMap: Record<string, [number, string]> = {
        INVALID_CREDENTIALS: [401, 'Teléfono o contraseña incorrectos.'],
      };
      const [httpStatus, message] = statusMap[result.error as string] ?? [401, 'Credenciales inválidas.'];
      return reply.status(httpStatus).send({
        success: false,
        error: { code: result.error, message },
      });
    }

    const { user } = result;

    let session;
    try { session = await createAccountSession(user.id, user.password); }
    catch { return reply.status(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } }); }
    if (!session) return reply.status(401).send({ success: false, error: { code: 'INVALID_CREDENTIALS' } });
    const token = await reply.jwtSign({
      sub: user.id,
      phone: user.phone,
      role: user.role,
      sid: session.id,
    }, { expiresIn: '15m' });

    const refreshToken = session.refreshToken;

    return reply.send({
      success: true,
      data: {
        token,
        refreshToken,
        user: {
          id: user.id,
          name: user.name,
          phone: user.phone,
          role: user.role,
          region: user.region,
          status: user.status,
          profilePhoto: user.profilePhoto,
          lastName: user.lastName,
        },
      },
    });
  });

  fastify.post('/auth/restaurant-login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: parsed.error.issues[0]?.message || 'Datos invalidos.',
        },
      });
    }

    let result;
    try {
      result = await authenticateUserByRole({
        phone: parsed.data.phone,
        password: parsed.data.password,
        role: UserRole.RESTAURANT,
      });
    } catch {
      return reply.status(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } });
    }

    if ('error' in result) {
      const statusMap: Record<string, [number, string]> = {
        INVALID_CREDENTIALS: [401, 'Teléfono o contraseña incorrectos.'],
      };
      const [httpStatus, message] = statusMap[result.error as string] ?? [401, 'Credenciales inválidas.'];
      return reply.status(httpStatus).send({
        success: false,
        error: { code: result.error, message },
      });
    }

    const { user } = result;

    let session;
    try { session = await createAccountSession(user.id, user.password); }
    catch { return reply.status(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } }); }
    if (!session) return reply.status(401).send({ success: false, error: { code: 'INVALID_CREDENTIALS' } });
    const token = await reply.jwtSign({
      sub: user.id,
      phone: user.phone,
      role: user.role,
      sid: session.id,
    }, { expiresIn: '15m' });

    const refreshToken = session.refreshToken;

    return reply.send({
      success: true,
      data: {
        token,
        refreshToken,
        user: {
          id: user.id,
          name: user.name,
          phone: user.phone,
          role: user.role,
          region: user.region,
          status: user.status,
          profilePhoto: user.profilePhoto,
          dateOfBirth: user.dateOfBirth,
          lastName: user.lastName,
        },
      },
    });
  });

  const resetPasswordSchema = z.object({
    newPassword: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres.').max(128),
  });

  fastify.post('/auth/reset-password', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const parsed = resetPasswordSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: parsed.error.issues[0]?.message || 'Datos invalidos.',
        },
      });
    }

    let decoded: { sub?: string; intent?: string; verification?: string; credentialVersion?: string };
    try {
      await request.jwtVerify();
      decoded = request.user as typeof decoded;

      if (
        decoded.intent !== 'password_reset' ||
        decoded.verification !== 'firebase_sms' ||
        typeof decoded.sub !== 'string' || !decoded.sub ||
        typeof decoded.credentialVersion !== 'string' || !/^[a-f0-9]{64}$/.test(decoded.credentialVersion)
      ) {
        throw new Error('Invalid intent');
      }

    } catch {
      return reply.status(401).send({
        success: false,
        error: {
          code: 'INVALID_TOKEN',
          message: 'El token de recuperación es inválido o ha expirado.',
        },
      });
    }
    try {
      const userId = decoded.sub!;
      const newHash = await bcryptjs.hash(parsed.data.newPassword, 12);
      const changed = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
        const user = await tx.user.findUnique({ where: { id: userId }, select: { password: true } });
        if (!user) return false;
        const expected = Buffer.from(passwordResetVersion(userId, user.password), 'hex');
        const actual = Buffer.from(decoded.credentialVersion!, 'hex');
        if (!crypto.timingSafeEqual(expected, actual)) return false;
        const result = await tx.user.updateMany({
          where: { id: userId, password: user.password, role: UserRole.CUSTOMER },
          data: { password: newHash },
        });
        if (result.count !== 1) return false;
        await revokeAllSessionsForUser(userId, tx);
        return true;
      }, { isolationLevel: 'ReadCommitted' });
      if (!changed) {
        return reply.status(401).send({
          success: false,
          error: { code: 'INVALID_TOKEN', message: 'El token de recuperación es inválido o ha expirado.' },
        });
      }
      return reply.send({ success: true, data: { message: 'La contraseña se actualizo correctamente.' } });
    } catch {
      return reply.status(503).send({
        success: false,
        error: { code: 'RECOVERY_UNAVAILABLE', message: 'No se pudo completar la recuperación. Intenta de nuevo.' },
      });
    }
  });

  const completeRegisterSchema = z.object({
    password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres.').max(128),
  });

  fastify.post('/auth/complete-register', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const parsed = completeRegisterSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        success: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: parsed.error.issues[0]?.message || 'Datos invalidos.',
        },
      });
    }

    try {
      await request.jwtVerify();
      const decoded = request.user as {
        phone: string;
        name?: string;
        lastName?: string;
        dateOfBirth?: string;
        email?: string;
        intent?: string;
        verification?: string;
      };

      if (
        decoded.intent !== 'register_confirm' ||
        decoded.verification !== 'firebase_sms' ||
        !isMexicanLocalPhone(decoded.phone)
      ) {
        throw new Error('Invalid intent');
      }

      if (!isEligibleCustomerBirthDate(decoded.dateOfBirth)) return invalidBirthDate(reply);

      const existingUser = await prisma.user.findFirst({
        where: { phoneNormalized: decoded.phone, role: UserRole.CUSTOMER },
      });

      if (existingUser) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'PHONE_ALREADY_REGISTERED',
            message: 'Este teléfono ya tiene una cuenta registrada.',
          },
        });
      }

      const role = UserRole.CUSTOMER;
      const region = 'default';
      const name = decoded.name || `Usuario ${decoded.phone.slice(-4)}`;
      const hashedPassword = await bcryptjs.hash(parsed.data.password, 10);

      const email = isRealEmail(decoded.email) ? normalizeEmail(decoded.email!) : null;

      if (isRealEmail(email)) {
        const emailExists = await prisma.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' } },
          select: { id: true },
        });
        if (emailExists) {
          return reply.status(409).send({
            success: false,
            error: {
              code: 'EMAIL_ALREADY_REGISTERED',
              message: 'Este correo ya tiene una cuenta registrada.',
            },
          });
        }
      }

      let createdUser;
      let session;
      try {
        ({ createdUser, session } = await prisma.$transaction(async tx => {
        const createdUser = await tx.user.create({
          data: {
            email,
            password: hashedPassword,
            phone: decoded.phone,
            phoneNormalized: decoded.phone,
            name,
            lastName: decoded.lastName || null,
            dateOfBirth: decoded.dateOfBirth ? new Date(decoded.dateOfBirth) : null,
            role,
            region,
          },
        });
        await tx.customer.create({ data: { userId: createdUser.id } });
        const session = await insertAccountSession(tx, createdUser.id);
        return { createdUser, session };
        }, { isolationLevel: 'ReadCommitted' }));
      } catch (err) {
        // Race de registro simultáneo: violación de unicidad (email o phone)
        if (err && (err as { code?: string }).code === 'P2002') {
          return reply.status(409).send({
            success: false,
            error: {
              code: 'ACCOUNT_CONFLICT',
              message: 'Ese telefono o correo ya tiene una cuenta registrada.',
            },
          });
        }
        throw err;
      }

      const user = createdUser;

      const token = await reply.jwtSign({
        sub: user.id,
        phone: user.phone,
        role: user.role,
        sid: session.id,
      }, { expiresIn: '15m' });

      return reply.send({
        success: true,
        data: {
          token,
          refreshToken: session.refreshToken,
          user: {
            id: user.id,
            name: user.name,
            phone: user.phone,
            role: user.role,
            region: user.region,
            status: user.status,
            profilePhoto: user.profilePhoto,
            dateOfBirth: user.dateOfBirth,
            lastName: user.lastName,
          },
        },
      });
    } catch (err) {
      const invalidJwt = (err as { code?: string }).code?.startsWith('FST_JWT');
      return reply.status(invalidJwt || (err as Error).message === 'Invalid intent' ? 401 : 503).send({
        success: false,
        error: {
          code: invalidJwt || (err as Error).message === 'Invalid intent' ? 'INVALID_TOKEN' : 'SESSION_UNAVAILABLE',
          message: 'No se pudo completar el registro.',
        },
      });
    }
  });

  class InvalidRefreshPrincipal extends Error {}
  const refreshCredential = z.object({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{64}$/) }).strict();
  const refreshRequest = refreshCredential.extend({
    operation: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
    activity: z.boolean().optional(),
  });
  fastify.post('/auth/refresh', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const parsed = refreshRequest.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: { code: 'INVALID_PAYLOAD' } });
    try {
      const data = await rotateAccountSessionPrepared(parsed.data.refreshToken, async (tx, session) => {
        const user = await tx.user.findUnique({ where: { id: session.userId } });
        if (!user || !await businessPrincipalAllowed(tx, { sub: user.id, role: user.role })) {
          throw new InvalidRefreshPrincipal();
        }
        const token = await reply.jwtSign({ sub: user.id, phone: user.phone, role: user.role, sid: session.id }, { expiresIn: '15m' });
        const windows = await tx.$queryRaw<Array<{ idle: Date; absolute: Date }>>`
          SELECT COALESCE("idleExpiresAt", "expiresAt") AS idle, COALESCE("absoluteExpiresAt", "expiresAt") AS absolute
          FROM "AccountSession" WHERE "id" = ${session.id}`;
        return {
          token, refreshToken: session.refreshToken, expiresIn: 15 * 60,
          ...(windows[0] ? { idleExpiresAt: windows[0].idle.toISOString(), absoluteExpiresAt: windows[0].absolute.toISOString() } : {}),
        };
      }, parsed.data.operation, parsed.data.activity === true);
      if (!data) return reply.status(401).send({ success: false, error: { code: 'INVALID_REFRESH_TOKEN' } });
      return reply.send({ success: true, data });
    } catch (error) {
      if (error instanceof InvalidRefreshPrincipal)
        return reply.status(401).send({ success: false, error: { code: 'INVALID_REFRESH_TOKEN' } });
      return reply.status(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } });
    }
  });
  fastify.post('/auth/logout', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const parsed = refreshCredential.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ success: false, error: { code: 'INVALID_PAYLOAD' } });
    try {
      await revokeAccountSession(parsed.data.refreshToken);
      return reply.send({ success: true });
    } catch {
      return reply.status(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } });
    }
  });
}
