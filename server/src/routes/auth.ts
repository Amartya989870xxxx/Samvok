import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { AuthLoginResponse } from '../../../shared/types';
import { requireStaff } from '../middleware/auth';
import { login, logout } from '../services/auth';

export function authRoutes(ctx: AppContext): Router {
  const r = Router();
  const body = z.strictObject({ pin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4–8 digits') });

  r.post('/login', (req, res) => {
    const { pin } = body.parse(req.body);
    const { token, expiresAt, staff } = login(ctx.db, ctx.config, pin, req.ip ?? 'unknown');
    const out: AuthLoginResponse = { token, role: staff.role, staff, expiresAt };
    res.json(out);
  });

  r.post('/logout', requireStaff, (req, res) => {
    logout(ctx.db, req.get('authorization')!.slice(7).trim(), req.auth.staff);
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => {
    res.json({ staff: req.auth.staff, customerSessionId: req.auth.customerSessionId });
  });

  return r;
}
