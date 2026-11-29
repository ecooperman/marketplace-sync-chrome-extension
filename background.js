// Talks to the Sales app for the page script. The request carries your Sales sign-in cookie (an extension may send it to a site it
// has permission for), and the app's cross-site guard lets it through because this extension's address is in the server's
// CSRF_TRUSTED_ORIGINS (see README, "Set it up").

const DEFAULT_BASE = "https://sell.evancooperman.com";

async function salesBase() {
  const { salesUrl } = await chrome.storage.sync.get("salesUrl");
  return (salesUrl || DEFAULT_BASE).replace(/\/+$/, "");
}

async function callSales(path, options = {}) {
  const base = await salesBase();
  const host = new URL(base).host;
  if (!(await chrome.permissions.contains({ origins: [`${new URL(base).origin}/*`] }))) {
    return { ok: false, error: `No permission for ${host}. Open the extension's options and click Save to allow it.` };
  }
  let response;
  try {
    response = await fetch(base + path, { credentials: "include", redirect: "manual", ...options });
  } catch (err) {
    return { ok: false, error: `Could not reach ${host} (${err.message}).` };
  }
  const signIn = { ok: false, error: `Not signed in to ${host}. Open ${base} in this browser, sign in, then try again.` };
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 302) return signIn;
  const isJson = (response.headers.get("content-type") || "").includes("application/json");
  if (!isJson) return signIn; // a sign-in page, not the app
  const body = await response.json();
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    if (response.status === 403) {
      return { ok: false, error: `${host} refused this (${detail}). If that says the request did not come from the app, this extension's address must be added to CSRF_TRUSTED_ORIGINS on the server (README, "Set it up"). Otherwise this account may not be an administrator.` };
    }
    return { ok: false, error: `${host} said: ${detail}` };
  }
  return { ok: true, result: body };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === "import") {
    callSales("/api/import" + (message.dryRun ? "?dry_run=true" : ""), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message.payload),
    }).then(sendResponse);
    return true; // answer asynchronously
  }
  if (message && message.type === "check") {
    // An empty dry-run import: proves the address, the sign-in and the cross-site check all work, and saves nothing.
    callSales("/api/import?dry_run=true", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [] }),
    }).then(sendResponse);
    return true;
  }
  return false;
});
