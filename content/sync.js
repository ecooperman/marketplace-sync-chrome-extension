// Runs on facebook.com/marketplace/*. On the Selling inbox it adds a small "Sync to Sales" panel. A sync opens each conversation
// in turn (the chat popup, exactly as clicking it would), reads who asked, when, and what they said, then shows what it would
// save before anything goes to the Sales app.
//
// What this code does to Facebook, in full (see README, "What it does and does not do"): it clicks inbox rows to open a
// conversation, the popup's "Chat settings" button to read the "Open in Messenger" address, its "View buyer" link to read the buyer's
// rating, and the Close buttons that undo those. press() refuses to click anything else. It never types, never sends a message, never touches the Archive / Delete / Block / Report
// entries in the settings menu, and never opens a personal (non-Marketplace) conversation.
(() => {
  "use strict";
  if (window.__marketplaceSyncLoaded) return;
  window.__marketplaceSyncLoaded = true;

  const P = window.SalesParse;
  const INBOX = /^\/marketplace\/inbox/;
  const PAUSE = [500, 1100]; // ms between conversations, so it reads like a person going through the list

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pause = () => sleep(PAUSE[0] + Math.random() * (PAUSE[1] - PAUSE[0]));

  async function waitFor(check, timeoutMs, everyMs = 150) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const found = check();
      if (found) return found;
      if (Date.now() > end) return null;
      await sleep(everyMs);
    }
  }

  // --- the page ------------------------------------------------------------------------------------------------------------

  function sellingTabSelected() {
    return [...document.querySelectorAll('[role="tab"]')].some((t) => P.clean(t.innerText) === "Selling" && t.getAttribute("aria-selected") === "true");
  }

  function isRow(el) {
    if (!el || el.getAttribute("role") !== "button") return false;
    const text = el.innerText || "";
    if (!text || text.length > 500 || el.getBoundingClientRect().width < 300) return false;
    return P.parseRowLines(text.split("\n")) !== null;
  }

  function inboxRows() {
    const main = document.querySelector('[role="main"]');
    return main ? [...main.querySelectorAll('[role="button"]')].filter(isRow) : [];
  }

  function describeRows() {
    const seen = new Map();
    return inboxRows().map((el) => {
      const parts = P.parseRowLines((el.innerText || "").split("\n"));
      const fp = P.fingerprint(el.innerText);
      const n = seen.get(fp) || 0; // two identical rows are told apart by their order
      seen.set(fp, n + 1);
      return { ...parts, fp, nth: n };
    });
  }

  function findRow(info) {
    const matches = inboxRows().filter((el) => P.fingerprint(el.innerText) === info.fp);
    return matches[info.nth] || null;
  }

  // The inbox loads a screenful at a time; scrolling to the bottom until it stops growing gets every conversation.
  async function loadAllRows(setStatus) {
    let last = -1;
    let stable = 0;
    for (let i = 0; i < 80 && stable < 3; i++) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(900);
      const n = inboxRows().length;
      setStatus(`Loading your inbox... ${n} conversations`);
      if (n === last) stable += 1;
      else {
        stable = 0;
        last = n;
      }
    }
    window.scrollTo(0, 0);
  }

  // The buyer's profile opens over the inbox as a dialog (it is how their rating is read): identified by its two buttons.
  const profileDialog = () =>
    [...document.querySelectorAll('[role="dialog"]')].find((d) => {
      const text = d.innerText || "";
      return /View profile/.test(text) && /Follow/.test(text);
    }) || null;

  const inMarketplacePopup = (el) => marketplaceLogs().some((log) => {
    const box = popupRoot(log);
    return !!box && box.contains(el);
  });

  // The popup header's "View buyer" link (it opens the profile over the inbox). Once a listing is pending or sold the header shows
  // "Mark as sold" instead and there is no such link. The chat's own "View buyer profile" link opens a new tab, so it is not used.
  const isViewBuyer = (el) => el.tagName === "A" && el.getAttribute("aria-label") === "View buyer" && inMarketplacePopup(el);

  // The Close button of the profile dialog only (not the notifications panel or anything else labelled Close).
  const isProfileClose = (el) => {
    const dialog = profileDialog();
    return el.getAttribute("aria-label") === "Close" && !!dialog && dialog.contains(el);
  };

  // The ONLY clicks this extension makes. Facebook ignores a bare element.click(), so a click is the full pointer sequence.
  function press(el) {
    const label = el.getAttribute("aria-label");
    if (label !== "Chat settings" && label !== "Close chat" && !isRow(el) && !isViewBuyer(el) && !isProfileClose(el)) {
      throw new Error("Refusing to click something that is not an inbox row, Chat settings, Close chat, View buyer or the profile's Close");
    }
    const r = el.getBoundingClientRect();
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, pointerId: 1, pointerType: "mouse", isPrimary: true };
    const fire = (type, extra) => el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, { ...base, ...extra }));
    ["pointerover", "mouseover", "pointerdown", "mousedown"].forEach((t) => fire(t, { buttons: 1 }));
    ["pointerup", "mouseup", "click"].forEach((t) => fire(t, { buttons: 0 }));
  }

  // Marketplace conversations only: their popup is labelled "Messages in conversation titled <name> · <listing>", while a personal
  // Messenger chat says "Messages in conversation with <name>" and is never read, clicked or closed here.
  const marketplaceLogs = () => [...document.querySelectorAll('[role="log"]')].filter((l) => /^Messages in conversation titled .+ · /.test(l.getAttribute("aria-label") || ""));

  function popupRoot(log) {
    let box = log;
    while (box && !box.querySelector('[aria-label="Chat settings"]')) box = box.parentElement;
    return box;
  }

  async function closeMarketplacePopups() {
    for (const log of marketplaceLogs()) {
      const root = popupRoot(log);
      const button = root && root.querySelector('[aria-label="Close chat"]');
      if (button) press(button);
    }
    await waitFor(() => marketplaceLogs().length === 0, 3000);
  }

  const MESSAGE = '[aria-label^="Enter, Message sent "]';

  // A long conversation shows its latest messages; scrolling the popup to the top loads the start, which holds "started this chat".
  async function loadWholeThread(log) {
    let scroller = log;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    let last = -1;
    for (let i = 0; i < 6; i++) {
      const count = log.querySelectorAll(MESSAGE).length;
      if (count && count === last) break;
      last = count;
      if (scroller) scroller.scrollTop = 0;
      await sleep(600);
    }
  }

  // The conversation's address, from the "Open in Messenger" link in the popup's settings menu. Reads the link; clicks nothing in the menu.
  async function readThreadId(root) {
    const button = root.querySelector('[aria-label="Chat settings"]');
    if (!button) return null;
    press(button);
    const link = await waitFor(() => [...document.querySelectorAll('[role="menu"] a[href*="/messages/t/"]')].find((a) => /\/messages\/t\/\d+/.test(a.getAttribute("href"))), 3000);
    const id = link ? (link.getAttribute("href").match(/\/messages\/t\/(\d+)/) || [])[1] || null : null;
    press(button); // the same button closes the menu again
    const gone = () => !document.querySelector('[role="menu"]');
    if (!(await waitFor(gone, 1200))) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
      await waitFor(gone, 1200); // if it is still there, closing the popup next takes it with it
    }
    return id;
  }

  async function closeProfileDialog() {
    const dialog = profileDialog();
    if (!dialog) return;
    const button = dialog.querySelector('[aria-label="Close"]');
    if (button) press(button);
    if (!(await waitFor(() => !profileDialog(), 3000))) throw new Error("The buyer's profile would not close");
  }

  // The buyer's Facebook rating, from their profile: opens it, reads the average and count from its accessibility labels, closes it.
  // Never throws: { checked, rating, error }. `checked` means the answer is final for now (a buyer with no rating, or no profile
  // link at all, is checked with rating null); an error leaves it unchecked so the next sync tries again.
  async function readBuyerRating(root) {
    try {
      const link = await waitFor(() => root && root.querySelector('a[aria-label="View buyer"]'), 2000);
      if (!link) return { checked: true, rating: null };
      press(link);
      const dialog = await waitFor(profileDialog, 6000);
      if (!dialog) return { checked: false, rating: null, error: "The buyer's profile did not open" };
      await waitFor(() => dialog.querySelector('[aria-label^="From "]'), 1500); // the rating arrives with the profile; wait a moment before deciding there is none
      const labels = [...dialog.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label"));
      const rating = P.parseRating(labels);
      await closeProfileDialog();
      return { checked: true, rating };
    } catch (err) {
      await closeProfileDialog().catch(() => {});
      return { checked: false, rating: null, error: err.message };
    }
  }

  async function readThread(info) {
    if (!sellingTabSelected()) return { error: "The Selling tab is not showing" };
    await closeProfileDialog().catch(() => {});
    await closeMarketplacePopups();
    const row = findRow(info);
    if (!row) return { error: "The conversation moved while syncing" };
    row.scrollIntoView({ block: "center" });
    await sleep(300);
    press(row);
    const log = await waitFor(() => marketplaceLogs().find((l) => (l.getAttribute("aria-label") || "").includes(" titled " + info.name + " · ")), 9000);
    if (!log) return { error: "The conversation did not open" };
    if (!(await waitFor(() => log.querySelector(MESSAGE), 6000))) return { error: "No messages appeared" };
    await loadWholeThread(log);
    const root = popupRoot(log);
    const messages = [...log.querySelectorAll(MESSAGE)].map((e) => P.parseMessageLabel(e.getAttribute("aria-label"))).filter(Boolean);
    let askingPrice = null;
    let listingUrl = null;
    const link = root && root.querySelector('a[href*="/marketplace/item/"]');
    if (link) {
      listingUrl = "https://www.facebook.com" + new URL(link.href).pathname;
      const line = (link.innerText || "").split("\n").map(P.clean).find((l) => /^(\$|Free)/i.test(l) && / - /.test(l));
      if (line) askingPrice = P.parseListingLine(line).price || null; // $0 and Free both mean "no price" here
    }
    const threadId = root ? await readThreadId(root) : null;
    const buyer = await readBuyerRating(root);
    const { inquiry, skipped } = P.buildInquiry({ name: info.name, messages, now: new Date(), asking: askingPrice, threadId, rating: buyer.rating });
    await closeMarketplacePopups();
    return { listing: info.listing, askingPrice, listingUrl, inquiry, skipped, messageCount: messages.length, ratingChecked: buyer.checked, rating: buyer.rating, ratingError: buyer.error };
  }

  // --- talking to the Sales app (through the background script) ---------------------------------------------------------------

  function importToSales(payload, dryRun) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "import", payload, dryRun }, (reply) => resolve(reply || { ok: false, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : "No answer from the extension" }));
    });
  }

  const store = {
    async get() {
      const data = await chrome.storage.local.get(["known", "lastSync", "ratings"]);
      return { known: new Set(data.known || []), lastSync: data.lastSync || null, ratings: data.ratings || {} };
    },
    async set(values) {
      await chrome.storage.local.set(values);
    },
  };

  // --- the panel ---------------------------------------------------------------------------------------------------------

  const CSS = `
    :host { all: initial; }
    .box { position: fixed; left: 16px; bottom: 16px; z-index: 2147483000; width: 290px; font: 13px/1.4 system-ui, sans-serif; color: #1c1e21; background: #fff; border: 1px solid #ccd0d5; border-radius: 10px; box-shadow: 0 4px 16px rgba(0,0,0,.2); padding: 10px 12px; }
    .head { display: flex; justify-content: space-between; align-items: center; font-weight: 600; }
    .msg { margin: 6px 0; white-space: pre-wrap; }
    .bar { height: 6px; background: #e4e6eb; border-radius: 3px; overflow: hidden; margin: 6px 0; display: none; }
    .bar div { height: 100%; width: 0; background: #2d7d46; transition: width .2s; }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
    button { font: inherit; padding: 5px 10px; border-radius: 6px; border: 1px solid #ccd0d5; background: #f0f2f5; cursor: pointer; }
    button.primary { background: #2d7d46; color: #fff; border-color: #2d7d46; }
    button.tiny { padding: 0 6px; }
    label { display: block; margin-top: 6px; color: #4b4f56; }
    .last { margin-top: 6px; color: #65676b; font-size: 12px; }
    .error { color: #b3261e; }
    .box.mini { width: auto; padding: 6px 10px; }
  `;

  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${CSS}</style>
    <div class="box">
      <div class="head"><span>Sync to Sales</span><button class="tiny" data-act="min" title="Shrink">-</button></div>
      <div class="body">
        <div class="msg"></div>
        <div class="bar"><div></div></div>
        <div class="actions"></div>
        <label><input type="checkbox" data-id="all"> Read every conversation again</label>
        <div class="last"></div>
      </div>
    </div>`;
  const ui = {
    box: shadow.querySelector(".box"),
    msg: shadow.querySelector(".msg"),
    bar: shadow.querySelector(".bar"),
    fill: shadow.querySelector(".bar div"),
    actions: shadow.querySelector(".actions"),
    all: shadow.querySelector('[data-id="all"]'),
    last: shadow.querySelector(".last"),
  };
  shadow.querySelector('[data-act="min"]').addEventListener("click", () => {
    const mini = ui.box.classList.toggle("mini");
    shadow.querySelector(".body").style.display = mini ? "none" : "";
  });

  function show(message, { error = false } = {}) {
    ui.msg.textContent = message;
    ui.msg.className = "msg" + (error ? " error" : "");
  }
  function progress(done, total) {
    ui.bar.style.display = total ? "block" : "none";
    ui.fill.style.width = total ? Math.round((100 * done) / total) + "%" : "0";
  }
  function buttons(list) {
    ui.actions.replaceChildren(
      ...list.map(([label, onClick, primary]) => {
        const b = document.createElement("button");
        b.textContent = label;
        if (primary) b.className = "primary";
        b.addEventListener("click", onClick);
        return b;
      })
    );
  }
  async function showLast() {
    const { lastSync } = await store.get();
    ui.last.textContent = lastSync ? `Last saved ${new Date(lastSync.at).toLocaleString()}: ${lastSync.summary}` : "Nothing synced yet.";
  }

  // --- a sync ------------------------------------------------------------------------------------------------------------

  let running = false;
  let stopRequested = false;

  function summarize(result) {
    return `${result.inquiries_created} new people, ${result.items_created} new listings, ${result.inquiries_updated} already known (links and replies refreshed)`;
  }

  async function sync() {
    if (running) return;
    if (!sellingTabSelected()) {
      show("Open the Selling tab first: this reads the conversations about things you are selling.", { error: true });
      return;
    }
    running = true;
    stopRequested = false;
    const readAll = ui.all.checked;
    buttons([["Stop", () => (stopRequested = true)]]);
    progress(0, 0);
    try {
      const { known, ratings } = await store.get();
      await loadAllRows((text) => show(text));
      const rows = describeRows();
      const startedAt = Date.now();
      const ratingKey = (r) => r.name + " · " + r.listing; // not the row's fingerprint: that changes with every new message
      // A conversation is opened when it is new or changed, or when its buyer's rating has not been read yet or is a week old.
      const todo = rows.filter((r) => readAll || !known.has(r.fp + ":" + r.nth) || P.ratingDue((ratings[ratingKey(r)] || {}).at, startedAt));
      const collected = [];
      const readOk = new Set();
      const ratingsRead = new Map();
      let ratingFailures = 0;
      let failures = 0;
      let skippedTimes = 0;
      for (let i = 0; i < todo.length && !stopRequested; i++) {
        const info = todo[i];
        show(`Reading ${i + 1} of ${todo.length}: ${info.name} · ${info.listing}`);
        progress(i, todo.length);
        let result;
        try {
          result = await readThread(info);
        } catch (err) {
          result = { error: err.message };
        }
        if (result.error || !result.inquiry) {
          failures += 1;
        } else {
          collected.push({ ...result, listing: result.listing });
          readOk.add(info.fp + ":" + info.nth);
          if (result.ratingChecked) ratingsRead.set(ratingKey(info), result.rating);
          else ratingFailures += 1;
        }
        skippedTimes += result.skipped || 0;
        await pause();
      }
      await closeMarketplacePopups();
      progress(0, 0);
      const unchanged = rows.length - todo.length;
      if (!collected.length) {
        show(failures ? `Could not read ${failures} conversations. Nothing to save.` : `Nothing new since the last sync (${unchanged} conversations unchanged).`, { error: failures > 0 });
        buttons([["OK", () => idle()]]);
        return;
      }
      show(`Read ${collected.length} conversations (${unchanged} unchanged, ${failures} could not be read). Checking with Sales...`);
      buttons([]);
      const payload = P.buildImport(collected);
      const preview = await importToSales(payload, true);
      if (!preview.ok) {
        show(preview.error, { error: true });
        buttons([["Try again", () => idle()]]);
        return;
      }
      const notes = [];
      if (failures) notes.push(`${failures} conversations could not be read and will be retried next time.`);
      if (ratingsRead.size) {
        const rated = [...ratingsRead.values()].filter(Boolean).length;
        notes.push(`${rated} of ${ratingsRead.size} buyers checked have a rating.`);
      }
      if (ratingFailures) notes.push(`${ratingFailures} buyers' ratings could not be read and will be retried next time.`);
      if (skippedTimes) notes.push(`${skippedTimes} messages had a time I could not read and were skipped.`);
      show(`Ready to save: ${summarize(preview.result)}.${notes.length ? "\n" + notes.join("\n") : ""}`);
      buttons([
        ["Save to Sales", async () => {
          buttons([]);
          show("Saving...");
          const saved = await importToSales(payload, false);
          if (!saved.ok) {
            show(saved.error, { error: true });
            buttons([["Try again", () => idle()]]);
            return;
          }
          const keep = new Set([...known].filter((k) => rows.some((r) => r.fp + ":" + r.nth === k)));
          readOk.forEach((k) => keep.add(k));
          const stillThere = new Set(rows.map(ratingKey));
          const checked = {};
          for (const [key, value] of Object.entries(ratings)) if (stillThere.has(key)) checked[key] = value;
          ratingsRead.forEach((value, key) => (checked[key] = { at: startedAt, ...(value || {}) }));
          const summary = summarize(saved.result);
          await store.set({ known: [...keep], ratings: checked, lastSync: { at: Date.now(), summary } });
          show(`Saved: ${summary}.`);
          showLast();
          buttons([["Done", () => idle()]]);
        }, true],
        ["Discard", () => idle()],
      ]);
    } catch (err) {
      show("Something went wrong: " + err.message, { error: true });
      buttons([["OK", () => idle()]]);
    } finally {
      running = false;
    }
  }

  function idle() {
    running = false;
    progress(0, 0);
    show(sellingTabSelected() ? "Reads your Selling conversations and sends who asked, in what order, to your Sales app. It never sends a message." : "Open the Selling tab to sync.");
    buttons([["Sync", () => sync(), true]]);
    showLast();
  }

  // For trying the page-reading code by hand in the console (README, "Testing"): nothing uses this in normal running.
  if (window.__SALES_SYNC_TEST) window.__SALES_SYNC_TEST.api = { describeRows, readThread, loadAllRows, sync, sellingTabSelected };

  // --- show the panel on the inbox only (Facebook changes pages without reloading, so watch the address) ---------------------

  setInterval(() => {
    // The buyer's profile changes the address while a sync reads a rating; the panel stays up through that.
    const wanted = INBOX.test(location.pathname) || running;
    if (wanted && !host.isConnected) {
      document.documentElement.appendChild(host);
      if (!running) idle();
    } else if (!wanted && host.isConnected) {
      host.remove();
    }
  }, 1000);
})();
