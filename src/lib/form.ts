// Petites aides pour lire les formulaires.
export const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
export const int = (fd: FormData, k: string) => {
  const n = parseInt(str(fd, k), 10);
  return Number.isFinite(n) ? n : 0;
};
export const bool = (fd: FormData, k: string) => (fd.get(k) === 'on' || fd.get(k) === '1' ? 1 : 0);

export const intParam = (v: string | undefined) => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Redirection avec message (affiché par la mise en page). */
export function withMessage(path: string, msg: string, kind: 'ok' | 'err' = 'ok') {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}${kind}=${encodeURIComponent(msg)}`;
}
