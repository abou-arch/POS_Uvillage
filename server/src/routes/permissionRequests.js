// Donner un droit depuis la caisse (contrat 0.21) : « Laisser [Prénom] le faire seul à l'avenir ».
//
// Au moment où un responsable tape son PIN pour autoriser une opération, il peut cocher cette case. Le serveur revérifie
// le PIN (la caisse ne fait que le contrôler localement) puis :
// - PIN de l'administrateur (permission backoffice.permissions) : le droit est donné tout de suite, pour ce magasin ;
// - PIN d'un autre responsable du magasin : une demande part à l'administrateur, qui l'accepte ou la refuse en un clic
//   au back-office (page Permissions, et une ligne du tableau de bord).
// Le droit donné est « Permis » (la personne fait seule), en gardant ses limites. La caisse le reçoit à sa synchro
// suivante et affiche le bandeau « nouveau droit ».
import { canApprove, requireStore } from '../core.js';
import { all, get, nowIso, run, tx } from '../db.js';
import { allows, audit, can, limitsText, permissionOf, requireCan } from '../permissions.js';
import { pinMatchesHash } from '../security.js';
import { fail, isId, isUuid } from '../validate.js';
import { inList, storesOf } from './common.js';

/** Droits qu'un responsable peut donner depuis la fenêtre du PIN : ceux qui demandent son accord à la caisse. */
export const GRANTABLE_AT_POS = [
  'sale.discount', 'sale.cancel', 'sale.refund', 'sale.delete_held', 'sale.out_of_stock', 'cash.movement', 'cash.close_gap',
  'customer.credit', 'customer.payment', 'stock.inventory', 'stock.loss',
];

/** PIN faux de suite avant un blocage, et durée du blocage (comme la caisse). */
export const MAX_PIN_FAILURES = 3;
export const PIN_LOCK_MS = 60_000;
const failures = new Map(); // approver_id → { count, lockedUntil }

function pinLocked(approverId, now = Date.now()) {
  const f = failures.get(approverId);
  return f !== undefined && f.lockedUntil > now;
}

function pinFailed(approverId, now = Date.now()) {
  const f = failures.get(approverId) ?? { count: 0, lockedUntil: 0 };
  const count = f.lockedUntil > 0 && f.lockedUntil <= now ? 1 : f.count + 1;
  failures.set(approverId, { count, lockedUntil: count >= MAX_PIN_FAILURES ? now + PIN_LOCK_MS : 0 });
  return MAX_PIN_FAILURES - count;
}

const SELECT = `SELECT r.*, u.name AS user_name, a.name AS requested_by_name, d.name AS decided_by_name, s.name AS store_name
  FROM permission_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users a ON a.id = r.requested_by
  LEFT JOIN users d ON d.id = r.decided_by LEFT JOIN stores s ON s.id = r.store_id`;

export function requestRow(row) {
  return {
    id: row.id, user_id: row.user_id, user_name: row.user_name, store_id: row.store_id, store_name: row.store_name ?? null,
    code: row.code, label: permissionOf(row.code)?.label ?? row.code, status: row.status, requested_by: row.requested_by,
    requested_by_name: row.requested_by_name, created_at: row.created_at, decided_by: row.decided_by,
    decided_by_name: row.decided_by_name ?? null, decided_at: row.decided_at,
  };
}

/** Donne le droit (« Permis », limites gardées) à l'utilisateur pour ce magasin. Dans la transaction de l'appelant. */
function grant(db, { userId, storeId, code, by }) {
  const user = get(db, 'SELECT id, role, role_id FROM users WHERE id = ?', userId);
  const current = can(db, user, code, { storeId });
  run(db, `INSERT INTO user_permissions (user_id, store_id, code, level, limits) VALUES (?, ?, ?, 'allow', ?)
    ON CONFLICT(user_id, COALESCE(store_id, ''), code) DO UPDATE SET level = 'allow', limits = excluded.limits`,
  userId, storeId, code, limitsText(current.limits ?? {}));
  audit(db, { userId: by, code: 'backoffice.permissions', storeId, ref: `user:${userId}:${code}`, level: 'allow' });
}

/** Routes de la caisse (/api/permission-requests). */
export function permissionRequestPosRoutes(r, db) {
  r.post('/permission-requests', async (req, res) => {
    const b = req.body ?? {};
    if (!isUuid(b.id)) fail(400, 'INVALID_DATA', 'id : UUID généré par la caisse');
    const known = get(db, `${SELECT} WHERE r.id = ?`, b.id);
    if (known) {
      if (known.user_id !== req.user.id) fail(404, 'NOT_FOUND', 'Demande introuvable');
      return res.json({ ...requestRow(known), duplicate: true });
    }
    const storeId = String(b.store_id ?? '');
    requireStore(req, storeId);
    if (!GRANTABLE_AT_POS.includes(b.code)) fail(400, 'INVALID_DATA', 'Ce droit ne se donne pas depuis la caisse');
    if (!isId(b.approver_id)) fail(400, 'INVALID_DATA', 'approver_id invalide');
    const current = can(db, req.user, b.code, { storeId }).level;
    if (current === 'allow' || current === 'allow_review') fail(409, 'ALREADY_ALLOWED', 'Vous avez déjà ce droit');

    const approver = get(db, 'SELECT id, name, role, role_id, pin_hash, active FROM users WHERE id = ?', b.approver_id);
    if (!approver || approver.active !== 1 || approver.id === req.user.id || !approver.pin_hash || !canApprove(db, approver, storeId)) {
      fail(403, 'FORBIDDEN', 'Responsable inconnu, ou pas responsable de ce magasin');
    }
    if (pinLocked(approver.id)) fail(429, 'PIN_LOCKED', `${MAX_PIN_FAILURES} PIN faux de suite : réessayez dans une minute`);
    if (!(await pinMatchesHash(String(b.pin ?? ''), approver.pin_hash))) {
      const left = pinFailed(approver.id);
      fail(403, 'PIN_INVALID', left > 0 ? 'PIN incorrect : rien n’est donné' : `${MAX_PIN_FAILURES} PIN faux de suite : réessayez dans une minute`);
    }
    failures.delete(approver.id);

    const direct = allows(db, approver, 'backoffice.permissions');
    const row = tx(db, () => {
      // Une demande déjà en attente pour ce droit : la même, pas une seconde ligne à traiter.
      const pending = get(db, `SELECT id FROM permission_requests WHERE user_id = ? AND store_id = ? AND code = ? AND status = 'pending'`,
        req.user.id, storeId, b.code);
      const at = nowIso();
      if (direct) {
        grant(db, { userId: req.user.id, storeId, code: b.code, by: approver.id });
        if (pending) {
          run(db, `UPDATE permission_requests SET status = 'granted', decided_by = ?, decided_at = ? WHERE id = ?`, approver.id, at, pending.id);
        }
      } else if (pending) {
        return get(db, `${SELECT} WHERE r.id = ?`, pending.id);
      }
      run(db, `INSERT INTO permission_requests (id, user_id, store_id, code, status, requested_by, created_at, decided_by, decided_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, b.id, req.user.id, storeId, b.code, direct ? 'granted' : 'pending', approver.id, at,
      direct ? approver.id : null, direct ? at : null);
      return get(db, `${SELECT} WHERE r.id = ?`, b.id);
    });
    res.status(201).json(requestRow(row));
  });
}

/** Routes du back-office (/api/admin/permission-requests) : administrateur seulement. */
export function permissionRequestAdminRoutes(r, db) {
  const adminOnly = (req, _res, next) => {
    requireCan(db, req, 'backoffice.permissions', { message: 'Réservé à l’administrateur' });
    next();
  };

  r.get('/permission-requests', adminOnly, (req, res) => {
    const status = String(req.query.status ?? 'pending');
    if (!['pending', 'granted', 'refused', 'all'].includes(status)) fail(400, 'INVALID_DATA', 'status : pending, granted, refused ou all');
    const storeIds = storesOf(req);
    const where = [`r.store_id IN (${inList(storeIds)})`];
    const params = [...storeIds];
    if (status !== 'all') { where.push('r.status = ?'); params.push(status); }
    const rows = all(db, `${SELECT} WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT 200`, ...params);
    res.json(rows.map(requestRow));
  });

  const decide = (accept) => (req, res) => {
    const row = get(db, `${SELECT} WHERE r.id = ?`, req.params.id);
    if (!row || !req.user.store_ids.includes(row.store_id)) fail(404, 'NOT_FOUND', 'Demande introuvable');
    if (row.status !== 'pending') fail(409, 'ALREADY_DECIDED', row.status === 'granted' ? 'Droit déjà donné' : 'Demande déjà refusée');
    tx(db, () => {
      if (accept) grant(db, { userId: row.user_id, storeId: row.store_id, code: row.code, by: req.user.id });
      run(db, `UPDATE permission_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'`,
        accept ? 'granted' : 'refused', req.user.id, nowIso(), row.id);
    });
    res.json(requestRow(get(db, `${SELECT} WHERE r.id = ?`, row.id)));
  };
  r.post('/permission-requests/:id/accept', adminOnly, decide(true));
  r.post('/permission-requests/:id/refuse', adminOnly, decide(false));
}
