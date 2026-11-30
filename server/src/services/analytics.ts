import type { Db } from '../db/connection';
import type { DashboardData, InventoryWarning } from '../../../shared/types';
import { nowIso, startOfTodayIso } from '../lib/time';
import { listAudit } from './audit';
import { listOrders } from './orders';
import { findStoreSettings } from './store';

const n = (db: Db, sql: string, ...params: (string | number)[]) => Number((db.prepare(sql).get(...params) as { v: number | null }).v ?? 0);

/** Active, low or out-of-stock variants, most urgent first. */
export function inventoryWarnings(db: Db, threshold: number): InventoryWarning[] {
  return (db.prepare(
    'SELECT id, sku, name, colour, size, stock FROM products WHERE active = 1 AND stock <= ? ORDER BY stock ASC, name ASC LIMIT 50',
  ).all(threshold) as { id: number; sku: string; name: string; colour: string; size: string; stock: number }[])
    .map((r) => ({ productId: r.id, sku: r.sku, name: r.name, colour: r.colour, size: r.size, stock: r.stock, level: r.stock === 0 ? 'out' : 'low' }));
}

/** Every figure is a SQL aggregate over real records; nothing is estimated or invented. */
export function dashboard(db: Db, utcOffsetMinutes: number): DashboardData {
  const today = startOfTodayIso(utcOffsetMinutes);
  const threshold = findStoreSettings(db)?.lowStockThreshold ?? 3;
  return {
    generatedAt: nowIso(),
    lowStockThreshold: threshold,
    products: {
      activeVariants: n(db, 'SELECT COUNT(*) v FROM products WHERE active = 1'),
      activeStyles: n(db, 'SELECT COUNT(*) v FROM (SELECT DISTINCT category, colour, name FROM products WHERE active = 1)'),
      totalUnits: n(db, 'SELECT SUM(stock) v FROM products WHERE active = 1'),
      stockValuePaise: n(db, 'SELECT SUM(stock * price_paise) v FROM products WHERE active = 1'),
    },
    interactions: {
      conversationsTotal: n(db, 'SELECT COUNT(*) v FROM conversation_sessions'),
      conversationsToday: n(db, 'SELECT COUNT(*) v FROM conversation_sessions WHERE created_at >= ?', today),
      customerMessagesToday: n(db, "SELECT COUNT(*) v FROM conversation_messages WHERE speaker = 'customer' AND created_at >= ?", today),
    },
    orders: {
      todayCount: n(db, "SELECT COUNT(*) v FROM orders WHERE status != 'cancelled' AND created_at >= ?", today),
      todayValuePaise: n(db, "SELECT SUM(total_paise) v FROM orders WHERE status != 'cancelled' AND created_at >= ?", today),
      openCount: n(db, "SELECT COUNT(*) v FROM orders WHERE status = 'confirmed'"),
      confirmedValuePaise: n(db, "SELECT SUM(total_paise) v FROM orders WHERE status != 'cancelled'"),
    },
    approvals: {
      pendingDiscounts: n(db, "SELECT COUNT(*) v FROM discount_requests WHERE status = 'pending'"),
      pendingSamProposals: n(db, "SELECT COUNT(*) v FROM sam_proposals WHERE status = 'pending' AND expires_at > ?", nowIso()),
    },
    warnings: inventoryWarnings(db, threshold),
    recentOrders: listOrders(db, 5),
    recentActivity: listAudit(db, 12),
  };
}

/** Non-cancelled orders since the start of today, newest first. */
export function ordersToday(db: Db, utcOffsetMinutes: number): { count: number; valuePaise: number; numbers: { orderNumber: string; totalPaise: number; status: string }[] } {
  const today = startOfTodayIso(utcOffsetMinutes);
  const rows = db.prepare("SELECT order_number, total_paise, status FROM orders WHERE status != 'cancelled' AND created_at >= ? ORDER BY id DESC")
    .all(today) as { order_number: string; total_paise: number; status: string }[];
  return {
    count: rows.length,
    valuePaise: rows.reduce((s, r) => s + r.total_paise, 0),
    numbers: rows.map((r) => ({ orderNumber: r.order_number, totalPaise: r.total_paise, status: r.status })),
  };
}
