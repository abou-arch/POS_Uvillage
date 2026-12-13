// Permissions (contrat 0.18) : ce que l'utilisateur ouvre dans le back-office, et la préparation des modifications
// faites sur la page Permissions. Fonctions pures, testées. Sans permissions (API plus ancienne) : règles par rôle.
import type { Grant, PermissionLevel, Permissions, Role, UserException } from '../api/types'

export const LEVEL_LABELS: Record<PermissionLevel, string> = {
  deny: 'Refusé',
  approval: 'Avec l’accord d’un responsable',
  allow: 'Permis',
  allow_review: 'Permis, à vérifier',
}
export const LEVELS: PermissionLevel[] = ['deny', 'approval', 'allow', 'allow_review']

/** Permis seul : allow, ou allow_review (permis, « à vérifier » plus tard). */
export const allowsAlone = (g: Grant | undefined) => g?.level === 'allow' || g?.level === 'allow_review'

/** Droit sur un code : la permission si l'API l'envoie, sinon la règle du rôle. */
export function hasRight(permissions: Permissions | undefined, role: Role, code: string, byRole: (role: Role) => boolean): boolean {
  const g = permissions?.[code]
  return g ? allowsAlone(g) : byRole(role)
}

const responsible = (r: Role) => r !== 'cashier'
const adminOnly = (r: Role) => r === 'admin'

/** Pages du menu et les permissions qui les ouvrent (l'une suffit). */
export const PAGE_RIGHTS: Record<string, { codes: string[]; byRole: (r: Role) => boolean }> = {
  'tableau-de-bord': { codes: ['backoffice.reports'], byRole: responsible },
  rapports: { codes: ['backoffice.reports'], byRole: responsible },
  'ventes-par-article': { codes: ['backoffice.reports'], byRole: responsible },
  breakline: { codes: ['backoffice.reports'], byRole: responsible },
  'a-verifier': { codes: ['backoffice.review'], byRole: responsible },
  ventes: { codes: ['backoffice.sales'], byRole: responsible },
  retours: { codes: ['backoffice.sales'], byRole: responsible },
  sessions: { codes: ['backoffice.sales'], byRole: responsible },
  articles: { codes: ['backoffice.access'], byRole: responsible },
  categories: { codes: ['backoffice.access'], byRole: responsible },
  stock: { codes: ['backoffice.stock'], byRole: responsible },
  inventaires: { codes: ['stock.inventory'], byRole: responsible },
  fournisseurs: { codes: ['backoffice.purchases'], byRole: responsible },
  achats: { codes: ['backoffice.purchases'], byRole: responsible },
  depenses: { codes: ['backoffice.purchases'], byRole: responsible },
  clients: { codes: ['backoffice.customers'], byRole: responsible },
  utilisateurs: { codes: ['backoffice.users', 'backoffice.reset_code'], byRole: responsible },
  magasins: { codes: ['backoffice.settings'], byRole: adminOnly },
  reglages: { codes: ['backoffice.settings', 'backoffice.store_policy'], byRole: responsible },
  fonctionnalites: { codes: ['backoffice.settings'], byRole: adminOnly },
  permissions: { codes: ['backoffice.permissions'], byRole: adminOnly },
}

/** Page ouverte à cet utilisateur ? Page inconnue : non. */
export function pageAllowed(permissions: Permissions | undefined, role: Role, page: string): boolean {
  const rights = PAGE_RIGHTS[page]
  if (!rights) return false
  return rights.codes.some((code) => hasRight(permissions, role, code, rights.byRole))
}

/** Back-office ouvert à cet utilisateur (connexion) : backoffice.access, sinon les responsables. */
export const backofficeAllowed = (permissions: Permissions | undefined, role: Role) =>
  hasRight(permissions, role, 'backoffice.access', responsible)

/** Permissions d'un rôle modifiées sur la page : seulement les codes dont le niveau a changé (limites gardées). */
export function roleChanges(current: Permissions, edited: Record<string, PermissionLevel>): Permissions {
  const out: Permissions = {}
  for (const [code, level] of Object.entries(edited)) {
    const before = current[code]
    if (before?.level !== level) out[code] = { level, limits: before?.limits ?? {} }
  }
  return out
}

/** Tableau rôle × droit : pour chaque rôle modifié, ses seuls changements (ordre des rôles gardé, rôles sans changement omis). */
export function matrixChanges(roles: { id: string; permissions: Permissions }[],
  edited: Record<string, Record<string, PermissionLevel>>): { roleId: string; permissions: Permissions }[] {
  return roles.map((r) => ({ roleId: r.id, permissions: roleChanges(r.permissions, edited[r.id] ?? {}) }))
    .filter((c) => Object.keys(c.permissions).length > 0)
}

/**
 * Exceptions d'une personne après modification d'une portée (tous ses magasins : storeId null, ou un magasin) :
 * celles des autres portées sont gardées ; dans cette portée, un choix vide retire l'exception, un niveau la pose
 * (limites gardées si le niveau ne change pas).
 */
export function mergeExceptions(existing: UserException[], storeId: string | null,
  choices: Record<string, PermissionLevel | ''>): UserException[] {
  const others = existing.filter((e) => e.store_id !== storeId)
  const here = new Map(existing.filter((e) => e.store_id === storeId).map((e) => [e.code, e]))
  const codes = new Set([...here.keys(), ...Object.keys(choices)])
  const kept: UserException[] = []
  for (const code of codes) {
    const choice = code in choices ? choices[code] : here.get(code)?.level ?? ''
    if (!choice) continue
    const before = here.get(code)
    kept.push({ code, store_id: storeId, level: choice, limits: before && before.level === choice ? before.limits : {} })
  }
  return [...others, ...kept.sort((a, b) => a.code.localeCompare(b.code))]
}
