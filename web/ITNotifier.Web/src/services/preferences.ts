// Browser privacy settings may block even the localStorage getter.
// Keep optional preferences usable in memory when persistence is unavailable.
export function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // React state still holds the current choice for this visit.
  }
}
