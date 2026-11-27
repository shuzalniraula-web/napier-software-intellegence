/** Sticky, local record that this browser has completed GitHub connection. */

export const GITHUB_CONNECTED_KEY = "nykst.github.connected";

export function githubConnectedLocally() {
  try {
    return localStorage.getItem(GITHUB_CONNECTED_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberGithubConnected() {
  try {
    localStorage.setItem(GITHUB_CONNECTED_KEY, "1");
  } catch {
    // Storage may be unavailable; the HttpOnly cookie is still authoritative.
  }
}

export function forgetGithubConnection() {
  try {
    localStorage.removeItem(GITHUB_CONNECTED_KEY);
    localStorage.removeItem("nykst.org");
    localStorage.removeItem("nykst.provider");
    localStorage.removeItem("nykst.repository");
  } catch {
    // Ignore storage failures — the cookie is cleared server-side.
  }
}
