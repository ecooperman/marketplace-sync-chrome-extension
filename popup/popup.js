const status = document.getElementById("status");

document.getElementById("open").addEventListener("click", async () => {
  await chrome.tabs.create({ url: "https://www.facebook.com/marketplace/inbox" });
  window.close();
});

document.getElementById("check").addEventListener("click", async () => {
  status.className = "";
  status.textContent = "Checking...";
  const reply = await chrome.runtime.sendMessage({ type: "check" });
  if (reply && reply.ok) {
    status.textContent = "Connected: signed in to Sales, and it accepts this extension.";
  } else {
    status.className = "error";
    status.textContent = (reply && reply.error) || "No answer from the extension.";
  }
});

document.getElementById("options").addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});
