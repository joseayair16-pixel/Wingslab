import { Prisma } from '@prisma/client';

/** Actividad: se mueve en cada rotación REAL, nunca por un timer ni por replay. */
export const ACCOUNT_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
export const DRIVER_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
/** Tope absoluto: nunca se extiende; obliga a reautenticar con credenciales. */
export const ABSOLUTE_MS = 90 * 24 * 60 * 60 * 1000;
/** El cliente renueva el access token antes de este margen. */
export const PROACTIVE_SKEW_MS = 2 * 60 * 1000;

export const IDLE_INTERVAL_SQL = Prisma.sql`INTERVAL '30 days'`;
export const ABSOLUTE_INTERVAL_SQL = Prisma.sql`INTERVAL '90 days'`;
