import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Db } from '../db/connection';
import type { StaffIdentity } from '../../../shared/types';
import { AppError } from '../lib/errors';
import { verifyStaffToken } from '../services/auth';
import { verifySamGuestToken } from '../services/samGuests';
import { verifyCustomerToken } from '../services/sessions';

export interface AuthContext {
  staff: StaffIdentity | null;
  /** Conversation IDs this request has proven access to via a customer token. */
  customerSessionId: string | null;
  /** A public SAM visitor allowed to use server speech only. */
  samGuest: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth: AuthContext;
  }
}

/**
 * Resolves identity from headers. Staff: `Authorization: Bearer <token>` from PIN login.
 * Customer: `X-Session-Id` + `X-Customer-Token` issued when the conversation started.
 * SAM visitor: `X-Sam-Guest`. Nothing spoken in a conversation can change these.
 */
export function resolveAuth(db: Db): RequestHandler {
  return (req, _res, next) => {
    const auth: AuthContext = { staff: null, customerSessionId: null, samGuest: false };
    const header = req.get('authorization');
    if (header?.startsWith('Bearer ')) auth.staff = verifyStaffToken(db, header.slice(7).trim());
    const sessionId = req.get('x-session-id');
    const token = req.get('x-customer-token');
    if (sessionId && token && verifyCustomerToken(db, sessionId, token)) auth.customerSessionId = sessionId;
    const guest = req.get('x-sam-guest');
    if (guest && verifySamGuestToken(guest)) auth.samGuest = true;
    req.auth = auth;
    next();
  };
}

/** Owner or shopkeeper. */
export const requireStaff: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth?.staff) return next(new AppError('UNAUTHORIZED', 'Staff login required'));
  next();
};

/** Owner only: store settings, products and prices, employees, knowledge, analytics. */
export const requireOwner: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth?.staff) return next(new AppError('UNAUTHORIZED', 'Owner login required'));
  if (req.auth.staff.role !== 'owner') return next(new AppError('FORBIDDEN', 'Only the owner can do this'));
  next();
};

/** Allows staff, or the customer who owns this conversation. */
export function assertSessionAccess(req: Request, sessionId: string): void {
  if (req.auth.staff) return;
  if (req.auth.customerSessionId === sessionId) return;
  throw new AppError('FORBIDDEN', 'You do not have access to this conversation');
}

/** Any authenticated party: staff or a customer with a valid conversation token. */
export const requireAnyParty: RequestHandler = (req, _res, next) => {
  if (!req.auth.staff && !req.auth.customerSessionId) return next(new AppError('UNAUTHORIZED', 'Start a conversation or log in first'));
  next();
};

/** Voice endpoints: staff, a customer, or a SAM visitor token. */
export const requireVoiceParty: RequestHandler = (req, _res, next) => {
  if (!req.auth.staff && !req.auth.customerSessionId && !req.auth.samGuest) return next(new AppError('UNAUTHORIZED', 'Start a conversation, open SAM or log in first'));
  next();
};
