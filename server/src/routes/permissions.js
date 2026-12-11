// Rôles et permissions (/api/admin/permissions, /api/admin/roles, /api/admin/users/:id/permissions) : administrateur
// seulement (permission backoffice.permissions, non délégable). Sans interface pour l'instant : le back-office viendra.
//   GET /permissions/catalog         codes, libellés, domaines, limites possibles, niveaux
//   GET /roles                       rôles et leurs permissions
//   GET /roles/:id/permissions       permissions d'un rôle
//   PUT /roles/:id/permissions       { permissions: { code: { level, limits } } } : codes donnés modifiés, autres gardés
//   GET /users/:id/permissions       rôle, exceptions et permissions qui s'appliquent (sans magasin, puis par magasin)
//   PUT /users/:id/permissions       { exceptions: [{ code, store_id|null, level, limits }] } : remplace toutes ses exceptions
import { all, get, run, tx } from '../db.js';
import {
  audit, CATALOG, cleanGrant, DOMAINS, LEVELS, limitsText, permissionsOf, requireCan, roleOf, storeOverrides,
} from '../permissions.js';
import { fail, isId } from '../validate.js';

const MAX_EXCEPTIONS = 500;

const grantRows = (db, roleId) => Object.fromEntries(
  all(db, 'SELECT code, level, limits FROM role_permissions WHERE role_id = ? ORDER BY code', roleId)
    .map((x) => [x.code, { level: x.level, limits: x.limits ? JSON.parse(x.limits) : {} }]),
);

export function permissionRoutes(r, db) {
  const adminOnly = (req, _res, next) => {
    requireCan(db, req, 'backoffice.permissions', { message: 'Réservé à l’administrateur' });
    next();
  };

  r.get('/permissions/catalog', adminOnly, (_req, res) => {
    res.json({
      levels: LEVELS,
      domains: DOMAINS,
      permissions: CATALOG.map((p) => ({ code: p.code, label: p.label, domain: p.domain, limits: p.limits, delegable: p.delegable, pos: p.pos })),
    });
  });

  r.get('/roles', adminOnly, (_req, res) => {
    res.json(all(db, 'SELECT * FROM roles ORDER BY system DESC, name').map((x) => ({
      id: x.id, name: x.name, system: x.system === 1, permissions: grantRows(db, x.id),
    })));
  });

  const roleOrFail = (id) => get(db, 'SELECT * FROM roles WHERE id = ?', id) ?? fail(404, 'NOT_FOUND', 'Rôle introuvable');

  r.get('/roles/:id/permissions', adminOnly, (req, res) => {
    const role = roleOrFail(req.params.id);
    res.json({ role_id: role.id, permissions: grantRows(db, role.id) });
  });

  r.put('/roles/:id/permissions', adminOnly, (req, res) => {
    const role = roleOrFail(req.params.id);
    if (role.id === 'admin') fail(422, 'ROLE_LOCKED', 'Le rôle Administrateur a toutes les permissions : il ne se modifie pas');
    const given = req.body?.permissions;
    if (!given || typeof given !== 'object' || Array.isArray(given)) fail(400, 'INVALID_DATA', 'permissions : { code: { level, limits } }');
    const entries = Object.entries(given);
    if (entries.length === 0 || entries.length > CATALOG.length) fail(400, 'INVALID_DATA', 'Aucune permission à modifier');
    const clean = entries.map(([code, value]) => [code, cleanGrant(code, value)]);
    tx(db, () => {
      for (const [code, g] of clean) {
        run(db, `INSERT INTO role_permissions (role_id, code, level, limits) VALUES (?, ?, ?, ?)
          ON CONFLICT(role_id, code) DO UPDATE SET level = excluded.level, limits = excluded.limits`, role.id, code, g.level, limitsText(g.limits));
        audit(db, { userId: req.user.id, code: 'backoffice.permissions', ref: `role:${role.id}:${code}`, level: g.level });
      }
    });
    res.json({ role_id: role.id, permissions: grantRows(db, role.id) });
  });

  const userOrFail = (id) => get(db, 'SELECT id, role, role_id FROM users WHERE id = ?', id) ?? fail(404, 'NOT_FOUND', 'Utilisateur introuvable');

  const userPermissions = (user) => {
    const permissions = permissionsOf(db, user);
    const stores = all(db, 'SELECT store_id FROM user_stores WHERE user_id = ? ORDER BY store_id', user.id).map((x) => x.store_id);
    return {
      user_id: user.id,
      role_id: roleOf(db, user),
      exceptions: all(db, 'SELECT code, store_id, level, limits FROM user_permissions WHERE user_id = ? ORDER BY code, store_id', user.id)
        .map((x) => ({ code: x.code, store_id: x.store_id, level: x.level, limits: x.limits ? JSON.parse(x.limits) : {} })),
      permissions,
      store_overrides: Object.fromEntries(stores.map((st) => [st, storeOverrides(db, user, st, permissions)])),
    };
  };

  r.get('/users/:id/permissions', adminOnly, (req, res) => {
    res.json(userPermissions(userOrFail(req.params.id)));
  });

  r.put('/users/:id/permissions', adminOnly, (req, res) => {
    const user = userOrFail(req.params.id);
    if (roleOf(db, user) === 'admin') fail(422, 'ROLE_LOCKED', 'Un administrateur a toutes les permissions : pas d’exception');
    const list = req.body?.exceptions;
    if (!Array.isArray(list) || list.length > MAX_EXCEPTIONS) fail(400, 'INVALID_DATA', `exceptions : liste (${MAX_EXCEPTIONS} au plus)`);
    const seen = new Set();
    const clean = list.map((e, index) => {
      const where = { index };
      if (!e || typeof e !== 'object' || Array.isArray(e)) fail(400, 'INVALID_DATA', 'Exception invalide', where);
      const extra = Object.keys(e).filter((k) => !['code', 'store_id', 'level', 'limits'].includes(k));
      if (extra.length) fail(400, 'INVALID_DATA', `Champ inconnu : ${extra[0]}`, where);
      const storeId = e.store_id ?? null;
      if (storeId !== null && (!isId(storeId) || !get(db, 'SELECT id FROM stores WHERE id = ?', storeId))) {
        fail(422, 'UNKNOWN_REFERENCE', 'Magasin inconnu', where);
      }
      const g = cleanGrant(e.code, { level: e.level, limits: e.limits }, where);
      const key = `${e.code}|${storeId ?? ''}`;
      if (seen.has(key)) fail(400, 'DUPLICATE', 'Même permission deux fois pour le même magasin', where);
      seen.add(key);
      return { code: e.code, storeId, ...g };
    });
    tx(db, () => {
      run(db, 'DELETE FROM user_permissions WHERE user_id = ?', user.id);
      for (const e of clean) {
        run(db, 'INSERT INTO user_permissions (user_id, store_id, code, level, limits) VALUES (?, ?, ?, ?, ?)',
          user.id, e.storeId, e.code, e.level, limitsText(e.limits));
      }
      audit(db, { userId: req.user.id, code: 'backoffice.permissions', ref: `user:${user.id}`, level: 'allow' });
    });
    res.json(userPermissions(user));
  });
}
