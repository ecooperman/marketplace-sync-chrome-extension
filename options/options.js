const DEFAULT_BASE = "https://sell.evancooperman.com";
const input = document.getElementById("url");
const status = document.getElementById("status");

chrome.storage.sync.get("salesUrl").then(({ salesUrl }) => {
  input.value = salesUrl || DEFAULT_BASE;
});

document.getElementById("save").addEventListener("click", async () => {
  status.className = "";
  let base;
  try {
    base = new URL(input.value.trim() || DEFAULT_BASE).origin;
  } catch (err) {
    status.className = "error";
    status.textContent = "That is not a web address.";
    return;
  }
  // Chrome only allows asking for a site's permission during a click, which is why this happens here and not later.
  const granted = await chrome.permissions.request({ origins: [`${base}/*`] });
  if (!granted) {
    status.className = "error";
    status.textContent = `Not saved: Chrome did not give this extension access to ${base}.`;
    return;
  }
  await chrome.storage.sync.set({ salesUrl: base });
  status.textContent = `Saved. Sales is at ${base}.`;
});
