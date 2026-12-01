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
  const PROFILE = /^\/marketplace\/profile\//; // a buyer's profile loaded as a page of its own (see resumeAfterInterruption)
  const INBOX_URL = "https://www.facebook.com/marketplace/inbox/";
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
    for (let i = 0; i < 80 && stable < 4; i++) { // (4 quiet looks of 1.2 s: a slow load must not end the loading early and leave part of the inbox unread)
      window.scrollTo(0, document.documentElement.scrollHeight);
      await sleep(1200);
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

  // A long conversation opens showing only its latest messages; older ones load as the popup is scrolled up, and Facebook drops the
  // newest from the page as that happens (a chat went 12, 20, 21, then 14 messages), so the count is no sign of progress. The popup's
  // scroller is a div INSIDE the log (found on the live page 2026-11-30), so it is looked for from a message upward: looking from the
  // log upward lands on <html>, so `scrollTop = 0` scrolled the whole page and the popup never loaded more, which is why a long
  // chat's first message was read late. This repeats until a start line shows ("<name> started this chat", or "<name> named the group"
  // for the other kind of chat, see P.isStartLine), or the earliest message stops changing for four tries in a row, or a minute
  // passes. Reached the top = a start line, or four tries with no change and no loading spinner.
  // Returns { labels, startLoaded }: the message labels read at the top, followed by any from the latest window that are not already
  // among them (they have dropped off the page by then, and they hold your replies and the last offer).
  const labelsOf = (log) => [...log.querySelectorAll(MESSAGE)].map((e) => e.getAttribute("aria-label"));
  const startSeen = (log) => P.isStartLine(log.textContent);
  const stillLoading = (log) => /Loading\.\.\./.test(log.textContent);

  function threadScroller(log) {
    let el = log.querySelector(MESSAGE);
    while (el && el !== document.body && el !== document.documentElement) {
      if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
      el = el.parentElement;
    }
    return null;
  }

  async function loadWholeThread(log) {
    const latest = labelsOf(log);
    const deadline = Date.now() + 60000;
    let stalls = 0;
    while (!startSeen(log) && Date.now() < deadline && stalls < 4) {
      const before = labelsOf(log)[0];
      const scroller = threadScroller(log);
      if (scroller) scroller.scrollTop = 0;
      else if (log.querySelector(MESSAGE)) log.querySelector(MESSAGE).scrollIntoView({ block: "start" });
      const moved = await waitFor(() => startSeen(log) || labelsOf(log)[0] !== before, 2500);
      stalls = moved ? 0 : stalls + 1;
    }
    await sleep(300);
    const top = labelsOf(log);
    const have = new Set(top);
    // The top is reached when a start line shows, or when nothing more would load (four tries, no change, no loading spinner): a kind
    // of chat start not seen yet then still reads correctly, since the earliest message on the page is the first one.
    const atTop = startSeen(log) || (stalls >= 4 && !stillLoading(log));
    return { labels: top.concat(latest.filter((label) => !have.has(label))), startLoaded: atTop };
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
      if (!dialog) {
        if (!PROFILE.test(location.pathname)) return { checked: false, rating: null, error: "The buyer's profile did not open" };
        // It opened as a page of its own, not a window over the inbox (same document, so this script is still running). Read the rating
        // off the page, the same labels the window has, then step back to the inbox rather than leave the sync on it.
        const loaded = await waitFor(() => /View profile/.test(document.body.innerText), 10000);
        if (loaded) await waitFor(() => document.querySelector('[aria-label^="From "]'), 1500);
        const rating = loaded ? P.parseRating([...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label"))) : null;
        history.back();
        await waitFor(() => INBOX.test(location.pathname), 8000);
        return loaded ? { checked: true, rating } : { checked: false, rating: null, error: "The buyer's profile opened as a page that did not finish loading" };
      }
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

  // `knownRatings` is what this run already learned about buyers (ratingKey -> {rating, count} or null): a buyer whose profile has
  // been read is not opened again, which is what stops a conversation from taking the page to a profile twice.
  async function readThread(info, knownRatings = {}) {
    if (!sellingTabSelected()) return { error: "The Selling tab is not showing" };
    await closeProfileDialog().catch(() => {});
    await closeMarketplacePopups();
    const row = findRow(info);
    if (!row) return { error: "The conversation moved while syncing" };
    row.scrollIntoView({ block: "center" });
    await sleep(300);
    press(row);
    const log = await waitFor(() => marketplaceLogs().find((l) => P.titleMatches(l.getAttribute("aria-label"), info.name)), 9000);
    if (!log) {
      // Say what was on screen, so a conversation that never opens can be worked out from the preview: the title looked for, and the
      // titles of whatever chat windows were open instead (none: the click opened nothing).
      const open = marketplaceLogs().map((l) => (l.getAttribute("aria-label") || "").replace(/^Messages in conversation titled /, ""));
      const detail = `looked for "${info.name} · ${info.listing}"; ` + (open.length ? "chat windows open: " + open.map((t) => `"${t}"`).join(", ") : "no chat window opened");
      return { error: "The conversation did not open", detail };
    }
    if (!(await waitFor(() => log.querySelector(MESSAGE), 6000))) return { error: "No messages appeared" };
    const thread = await loadWholeThread(log);
    if (!thread.startLoaded) {
      // Saving the earliest message that did load would put this buyer later in the queue than they asked: say so instead.
      const earliest = thread.labels.map(P.parseMessageLabel).filter(Boolean)[0];
      await closeMarketplacePopups();
      return { error: "The start of the chat did not load", startMissing: true, detail: earliest ? `the earliest message that loaded was sent ${earliest.when}` : "no messages loaded" };
    }
    const root = popupRoot(log);
    const messages = thread.labels.map((label) => P.parseMessageLabel(label)).filter(Boolean);
    let askingPrice = null;
    let listingUrl = null;
    const link = root && root.querySelector('a[href*="/marketplace/item/"]');
    if (link) {
      listingUrl = "https://www.facebook.com" + new URL(link.href).pathname;
      const line = (link.innerText || "").split("\n").map(P.clean).find((l) => /^(\$|Free)/i.test(l) && / - /.test(l));
      if (line) askingPrice = P.parseListingLine(line).price || null; // $0 and Free both mean "no price" here
    }
    const threadId = root ? await readThreadId(root) : null;
    const known = Object.prototype.hasOwnProperty.call(knownRatings || {}, ratingKey(info));
    const buyer = known ? { checked: true, rating: knownRatings[ratingKey(info)] } : await readBuyerRating(root);
    const { inquiry, skipped } = P.buildInquiry({ name: info.name, messages, now: new Date(), asking: askingPrice, threadId, rating: buyer.rating });
    await closeMarketplacePopups();
    return { listing: info.listing, askingPrice, listingUrl, inquiry, skipped, messageCount: messages.length, ratingChecked: buyer.checked, rating: buyer.rating, ratingError: buyer.error };
  }

  // --- talking to the Sales app (through the background script) ---------------------------------------------------------------

  const SALES_ANSWER_MS = 45000;

  // Asks the background script to call Sales. Always answers within SALES_ANSWER_MS, with { ok, result } or { ok: false, error }: a page
  // whose extension was reloaded since it opened cannot reach it at all, and without a limit that would wait forever.
  function importToSales(payload, dryRun) {
    const ask = new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "import", payload, dryRun }, (reply) => resolve(reply || { ok: false, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : "No answer from the extension" }));
      } catch (err) {
        resolve({ ok: false, error: "The extension was reloaded or updated since this page opened, so this page can no longer reach it. Reload this Facebook page." });
      }
    });
    const limit = (window.__SALES_SYNC_TEST && window.__SALES_SYNC_TEST.salesAnswerMs) || SALES_ANSWER_MS;
    const giveUp = new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: `Sales did not answer within ${Math.round(limit / 1000)} seconds.` }), limit));
    return Promise.race([ask, giveUp]);
  }

  const store = {
    async get() {
      const data = await chrome.storage.local.get(["known", "lastSync", "ratings", "ratingTries", "pending", "active", "resumeCount"]);
      const pending = data.pending && Array.isArray(data.pending.collected) && Array.isArray(data.pending.readOk) ? data.pending : null;
      return { known: new Set(data.known || []), lastSync: data.lastSync || null, ratings: data.ratings || {}, ratingTries: data.ratingTries || {}, pending, active: data.active || null, resumeCount: data.resumeCount || 0 };
    },
    async set(values) {
      await chrome.storage.local.set(values);
    },
    async clearPending() {
      await chrome.storage.local.remove("pending");
    },
    async clearActive() {
      await chrome.storage.local.remove(["active", "resumeCount"]);
    },
  };

  const skipKey = (row) => row.fp + ":" + row.nth;
  const ratingKey = (row) => row.name + " · " + row.listing; // not the row's fingerprint: that changes with every new message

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

  // What a run read is written to browser storage after every conversation, so nothing is lost to a reload, a sleep or a stop.
  async function savePending(run) {
    try {
      await store.set({ pending: run });
    } catch (err) {
      // The run carries on in memory; it just cannot be recovered if the page goes.
    }
  }

  // Asks Sales what saving `run` would do, shows that, and offers Save. `rows` is the inbox as it was when the run began (kept for the
  // preview; Save no longer prunes by it); it is null when a run left over from before a reload is being saved. Whatever goes wrong, the run stays in storage.
  async function review(run, { rows = null, notes = [] } = {}) {
    buttons([]);
    store.clearActive().catch(() => {});
    show(`Checking ${run.collected.length} conversations with Sales...`);
    const payload = P.buildImport(run.collected);
    const preview = await importToSales(payload, true);
    if (!preview.ok) {
      show(`${preview.error}\nWhat was read is kept.`, { error: true });
      buttons([["Try again", () => review(run, { rows, notes }), true], ["Leave it for now", () => idle()]]);
      return;
    }
    const lines = [...notes];
    const checked = Object.values(run.ratings);
    if (checked.length) lines.push(`${checked.filter(Boolean).length} of ${checked.length} buyers checked have a rating.`);
    show(`Ready to save: ${summarize(preview.result)}.${lines.length ? "\n" + lines.join("\n") : ""}`);
    const doSave = async () => {
      buttons([]);
      show("Saving...");
      const saved = await importToSales(payload, false);
      if (!saved.ok) {
        show(`${saved.error}\nWhat was read is kept.`, { error: true });
        buttons([["Try saving again", doSave, true], ["Leave it for now", () => idle()]]);
        return;
      }
      const summary = summarize(saved.result);
      let gaveUp = [];
      try {
        const { known, ratings, ratingTries } = await store.get();
        // Nothing is forgotten because it is missing from the inbox rows as they look now: the inbox may have loaded only part of its
        // rows (a save after a partial load once forgot about 130 conversations, and the next sync read them all again, 2026-11-30).
        // Keys of rows that have changed are simply never matched again; the list is capped so it cannot grow without end.
        const keep = new Set(known);
        run.readOk.forEach((k) => keep.add(k));
        const kept = { ...ratings };
        for (const [key, value] of Object.entries(run.ratings)) {
          kept[key] = { at: run.startedAt, ...(value || {}) };
          if (!value && ratings[key] && ratings[key].unavailable) kept[key].unavailable = true; // not opened this time: still unavailable
        }
        const settled = P.settleRatingTries(ratingTries, run);
        for (const key of settled.gaveUp) kept[key] = { at: run.startedAt, unavailable: true };
        const tries = {};
        for (const [key, n] of Object.entries(settled.tries)) tries[key] = n;
        await store.set({ known: [...keep].slice(-5000), ratings: kept, ratingTries: tries, lastSync: { at: Date.now(), summary } });
        gaveUp = settled.gaveUp;
        await store.clearPending();
      } catch (err) {
        show(`Saved: ${summary}.\nBut this page could not note that it was saved (${err.message}). Reload the page; syncing again is safe.`, { error: true });
        buttons([["OK", () => idle()]]);
        return;
      }
      const gaveUpNote = gaveUp.length ? `\nGave up on ${gaveUp.length} buyers' profiles after ${P.RATING_TRIES_LIMIT} failed tries (Facebook does not show them), so they are marked unavailable and will not be opened again: ${gaveUp.join("; ")}.` : "";
      show(`Saved: ${summary}.${gaveUpNote}`);
      showLast();
      buttons([["Done", () => idle()]]);
    };
    buttons([["Save to Sales", doSave, true], ["Discard", async () => { await store.clearPending().catch(() => {}); idle(); }]]);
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
      const { known, ratings, pending } = await store.get();
      const run = pending || P.newRun(Date.now()); // a run left unsaved (a reload, a sleep, a Stop) carries on where it was
      const done = new Set(run.readOk);
      await loadAllRows((text) => show(text));
      const rows = describeRows();
      // A conversation is opened when it is new or changed, or when its buyer's rating has never been read (or the last try failed). A
      // rating that is already on file is refreshed whenever its conversation is opened for some other reason, never on a timer.
      const todo = rows.filter((r) => !done.has(skipKey(r)) && (readAll || !known.has(skipKey(r)) || P.ratingDue((ratings[ratingKey(r)] || {}).at)));
      const failures = {};
      const failedList = []; // which conversations, for the preview
      let failed = 0;
      let streak = 0;
      const ratingFailures = {}; // reason -> count, for buyers whose profile could not be read
      const ratingFailedList = []; // which buyers, for the preview
      let ratingOnFile = 0; // how many of those already had a rating stored (they keep it)
      // A full re-read opens every conversation, but a buyer whose rating is already on file and whose conversation has not changed is
      // not looked up again: 190 profile opens in a row is what made 99 of them fail on 2026-11-29.
      const seeded = {};
      for (const r of rows) {
        const entry = ratings[ratingKey(r)];
        if (!readAll && entry && entry.unavailable) seeded[ratingKey(r)] = null; // Facebook does not show this profile: not opened again (a full re-read tries once more)
        else if (readAll && known.has(skipKey(r)) && !(entry && entry.unavailable) && P.storedRating(entry) !== undefined) seeded[ratingKey(r)] = P.storedRating(entry);
      }
      let skippedTimes = 0;
      let gaveUpBecause = null;
      let notReached = 0;
      for (let i = 0; i < todo.length && !stopRequested; i++) {
        const info = todo[i];
        show(`Reading ${i + 1} of ${todo.length}: ${info.name} · ${info.listing}`);
        progress(i, todo.length);
        if (P.troubled(run, skipKey(info))) {
          // Opening this one has already taken the page off the inbox twice: it is left for you to look at, not tried a third time.
          const why = "Opening it took Facebook off the inbox";
          failures[why] = (failures[why] || 0) + 1;
          failedList.push({ name: info.name, listing: info.listing, why });
          failed += 1;
          continue;
        }
        // Written before each conversation is opened: if the page is taken away mid-read (a full page load wipes this script), the next
        // load finds it and knows a sync was going, and on which conversation.
        await store.set({ active: { at: Date.now(), key: skipKey(info), ratingKey: ratingKey(info), name: info.name, listing: info.listing } }).catch(() => {});
        let result;
        try {
          result = await ((window.__SALES_SYNC_TEST && window.__SALES_SYNC_TEST.readThread) || readThread)(info, { ...seeded, ...run.ratings }); // (the test hook stands in for Facebook)
        } catch (err) {
          result = { error: err.message };
        }
        skippedTimes += result.skipped || 0;
        if (result.error || !result.inquiry) {
          const why = result.error || "None of its messages had a time I could read";
          failures[why] = (failures[why] || 0) + 1;
          failedList.push({ name: info.name, listing: info.listing, why, detail: result.detail });
          failed += 1;
          if (!result.startMissing) streak += 1; // a chat whose start would not load says nothing about Facebook having stopped opening chats
          if (streak >= P.FAIL_STREAK_LIMIT) {
            gaveUpBecause = why;
            notReached = todo.length - i - 1;
            break;
          }
        } else {
          streak = 0;
          P.addRead(run, { skip: skipKey(info), rating: ratingKey(info) }, result);
          if (!result.ratingChecked) {
            const why = result.ratingError || "The buyer's profile could not be read";
            ratingFailures[why] = (ratingFailures[why] || 0) + 1;
            ratingFailedList.push({ name: info.name, listing: info.listing, why });
            if (!P.ratingDue((ratings[ratingKey(info)] || {}).at)) ratingOnFile += 1;
          }
          await savePending(run);
        }
        await pause();
      }
      await closeMarketplacePopups();
      progress(0, 0);
      const notes = [];
      if (gaveUpBecause) {
        notes.push(`Stopped early: ${P.FAIL_STREAK_LIMIT} conversations in a row could not be read (${gaveUpBecause}), so ${notReached} more were not tried. Facebook may have stopped opening chats, or the page changed. Reload the page and Sync again to carry on from here.`);
      } else if (stopRequested) {
        notes.push("You stopped it. Sync again to carry on from here.");
      }
      if (failed) notes.push(`${P.failureSummary(failures)}. They will be tried again next time.\n${P.failureDetail(failedList)}`);
      const ratingNote = P.ratingFailureNote(ratingFailures, ratingOnFile);
      if (ratingNote) notes.push(`${ratingNote}\n${P.failureDetail(ratingFailedList)}`);
      if (skippedTimes) notes.push(`${skippedTimes} messages had a time I could not read and were skipped.`);
      if (!run.collected.length) {
        const unchanged = rows.length - todo.length;
        show(failed ? `Could not read any conversation.\n${notes.join("\n")}` : `Nothing new since the last sync (${unchanged} conversations unchanged).`, { error: failed > 0 });
        buttons([["OK", () => idle()]]);
        return;
      }
      await review(run, { rows, notes });
    } catch (err) {
      show("Something went wrong: " + err.message + "\nWhat was read so far is kept.", { error: true });
      buttons([["OK", () => idle()]]);
    } finally {
      running = false;
      store.clearActive().catch(() => {});
    }
  }

  // Unsaved results from an earlier run (the page was reloaded, it was stopped, or Sales could not be reached): offer to save or drop them.
  async function offerPending() {
    try {
      const { pending, active } = await store.get();
      if (!pending || !pending.collected.length || running) return;
      const n = pending.collected.length;
      const was = active && active.name && Date.now() - active.at < 60 * 60 * 1000 ? `\nIt was reading ${active.name} · ${active.listing} when it stopped.` : "";
      show(`${n} conversation${n === 1 ? " was" : "s were"} read earlier and never saved.${was}`);
      buttons([
        ["Review and save", () => review(pending), true],
        ["Sync", () => sync()],
        ["Discard", async () => { await store.clearPending().catch(() => {}); await store.clearActive().catch(() => {}); idle(); }],
      ]);
    } catch (err) {
      // storage unavailable (the extension was reloaded under this page): the plain panel below is all there is
    }
  }

  function idle() {
    running = false;
    progress(0, 0);
    show(sellingTabSelected() ? "Reads your Selling conversations and sends who asked, in what order, to your Sales app. It never sends a message." : "Open the Selling tab to sync.");
    buttons([["Sync", () => sync(), true]]);
    showLast();
    offerPending();
  }

  // For trying the page-reading code by hand in the console (README, "Testing"): nothing uses this in normal running.
  if (window.__SALES_SYNC_TEST) window.__SALES_SYNC_TEST.api = { describeRows, readThread, loadAllRows, sync, sellingTabSelected, review, offerPending, idle };

  // --- show the panel on the inbox only (Facebook changes pages without reloading, so watch the address) ---------------------

  let resuming = false; // true while this page is carrying on a sync that was interrupted (see resumeAfterInterruption)

  setInterval(() => {
    // The buyer's profile changes the address while a sync reads a rating; the panel stays up through that.
    const wanted = INBOX.test(location.pathname) || running || resuming;
    if (wanted && !host.isConnected) {
      document.documentElement.appendChild(host);
      if (!running && !resuming) idle();
    } else if (!wanted && host.isConnected) {
      host.remove();
    }
  }, 1000);

  // --- when the page is taken off the inbox mid-sync -------------------------------------------------------------------------------
  // Facebook sometimes opens a buyer's profile as a page of its own instead of a window over the inbox. That is a full page load, which
  // ends the sync with the page it ran on. What was read is already in storage, and a marker says which conversation was being read:
  //  * on the profile page, read the rating off it (the same labels the window has), write it into the run, and go back to the inbox;
  //  * on the inbox, if the Selling tab is showing, carry on by itself (the conversation is read again, this time without opening the
  //    profile, since its rating is known); if it is not, say so and wait for you to press Sync.
  // It goes back with the browser's own Back; it clicks nothing on the profile page.
  const MAX_RESUMES = 60;

  async function leaveProfilePage() {
    if (history.length > 1) history.back();
    else location.assign(INBOX_URL);
  }

  async function readProfilePage(active) {
    resuming = true;
    try {
      show("Facebook opened a buyer's profile as a page. Reading the rating, then going back to the inbox...");
      const loaded = await waitFor(() => /View profile/.test(document.body.innerText), 10000);
      if (loaded) await waitFor(() => document.querySelector('[aria-label^="From "]'), 1500);
      const { pending } = await store.get();
      const run = pending || P.newRun(active.at);
      if (loaded) run.ratings[active.ratingKey] = P.parseRating([...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label"))); // null: this buyer has none
      P.noteTrouble(run, active.key);
      await store.set({ pending: run, active: { ...active, at: Date.now(), handled: true } });
    } catch (err) {
      // nothing to record: it goes back anyway, and the conversation is not tried a third time (see P.troubled)
    }
    await leaveProfilePage();
  }

  async function carryOnOnInbox(active, resumeCount) {
    resuming = true;
    try {
      if (!active.handled) {
        // The page died some other way while this conversation was open (a reload, a crash): count it, so it is not retried forever.
        const { pending } = await store.get();
        const run = pending || P.newRun(active.at);
        P.noteTrouble(run, active.key);
        await store.set({ pending: run });
      }
      show("The page was taken off the inbox while syncing. Waiting for the Selling tab to carry on...");
      const ready = await waitFor(() => sellingTabSelected() && inboxRows().length > 0, 20000);
      if (!ready || resumeCount >= MAX_RESUMES) {
        resuming = false;
        idle();
        show(`The page was taken off the inbox while syncing${active.name ? ` (it was reading ${active.name} · ${active.listing})` : ""}. Open the Selling tab and press Sync to carry on; what was read is kept.`, { error: true });
        return;
      }
      await store.set({ resumeCount: resumeCount + 1 });
      resuming = false;
      await sync();
    } catch (err) {
      resuming = false;
    }
  }

  async function resumeAfterInterruption() {
    try {
      const { active, resumeCount } = await store.get();
      if (!P.interrupted(active, Date.now())) return;
      if (PROFILE.test(location.pathname)) await readProfilePage(active);
      else if (INBOX.test(location.pathname)) await carryOnOnInbox(active, resumeCount);
    } catch (err) {
      // storage unavailable (the extension was reloaded under this page): nothing to carry on
    }
  }
  if (!(window.__SALES_SYNC_TEST && window.__SALES_SYNC_TEST.noResume)) resumeAfterInterruption();
})();
