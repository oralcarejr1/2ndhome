/** Local UI preferences only. Never cache project content here. */
export function panelPreferences() {
  const defaults = { left: true, right: typeof window === 'undefined' || window.innerWidth >= 1100 };
  try {
    const saved = JSON.parse(localStorage.getItem('2ndhome:panels') || 'null');
    if (typeof saved?.left === 'boolean' && typeof saved.right === 'boolean') return saved as typeof defaults;
  } catch { /* private mode or invalid value */ }
  return defaults;
}

export const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
