export const preferenceKeys = {
  youtubeConsent: "dwik-map.youtube-consent",
  listExpanded: "dwik-map.list-expanded",
  listSort: "dwik-map.list-sort",
} as const;

export function readPreference(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.warn(`Einstellung ${key} konnte nicht gelesen werden.`, error);
    return null;
  }
}

export function writePreference(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn(`Einstellung ${key} konnte nicht gespeichert werden.`, error);
    return false;
  }
}
