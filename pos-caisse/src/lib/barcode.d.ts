export type BarcodeCheck = { ok: true; code: string | null } | { ok: false; error: string };
export function isValidGtin(code: string): boolean;
export function normalizeBarcode(value: unknown): BarcodeCheck;
export function isStoreInternal(code: string): boolean;
