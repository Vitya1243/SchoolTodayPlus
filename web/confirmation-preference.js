const key = (scope) => "vtoday-confirmation:" + scope + ":important";

export function importantConfirmationsEnabled(scope) {
  if (!scope) return false;
  try {
    return localStorage.getItem(key(scope)) === "on";
  } catch {
    return false;
  }
}

export function setImportantConfirmations(scope, enabled) {
  if (!scope) return false;
  try {
    localStorage.setItem(key(scope), enabled ? "on" : "off");
    return true;
  } catch {
    return false;
  }
}
