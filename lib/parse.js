// Pure functions that turn what Facebook Marketplace shows into what the Sales app stores. No page access here, so they can be
// tested on their own (tests/run.js). Everything hangs off one global, SalesParse, so the content script can use it.
(function (root) {
  const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

  function clean(text) {
    return String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  }

  // "Maria · Yoga/Foam Roller Exercise Storage" -> { name: "Maria", listing: "Yoga/Foam Roller Exercise Storage" }
  function splitTitle(line) {
    const text = clean(line);
    const at = text.indexOf(" · ");
    if (at < 0) return null;
    const name = clean(text.slice(0, at));
    const listing = clean(text.slice(at + 3));
    return name && listing ? { name, listing } : null;
  }

  // "November" or "Nov" -> 10; -1 when it is not a month.
  function monthIndex(word) {
    const w = word.toLowerCase();
    return MONTHS.findIndex((m) => m === w || (w.length === 3 && m.slice(0, 3) === w));
  }

  // What a row in the inbox says, from its lines of text: [Unread,] name, " · Listing", last message, time. A row that is not a
  // conversation about a listing returns null.
  function parseRowLines(lines) {
    const kept = lines.map((l) => String(l)).filter((l) => clean(l) && clean(l) !== "Unread");
    const at = kept.findIndex((l) => clean(l).charAt(0) === "\u00b7");
    if (at < 1) return null;
    const name = clean(kept[at - 1]);
    const listing = clean(clean(kept[at]).slice(1));
    if (!name || !listing) return null;
    return { name, listing, preview: clean(kept[at + 1] || ""), time: clean(kept[kept.length - 1] || "") };
  }

  function hour24(hour, meridiem) {
    const h = parseInt(hour, 10) % 12;
    return /^p/i.test(meridiem) ? h + 12 : h;
  }

  function atDay(day, hour, minute) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
  }

  // The time Facebook prints beside a message, in the viewer's local time. It prints a full date for older messages
  // ("November 21, 2026, 5:53 PM"), a weekday for the last week ("Friday 3:02pm"), "Today"/"Yesterday" or just a time for today.
  // Returns a Date, or null when the wording is one we do not know (the caller counts those instead of guessing).
  function parseWhen(text, now) {
    const s = clean(text);
    let m = s.match(/^([A-Za-z]+) (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}) ?([AaPp][Mm])$/);
    if (m && monthIndex(m[1]) >= 0) {
      return new Date(parseInt(m[3], 10), monthIndex(m[1]), parseInt(m[2], 10), hour24(m[4], m[6]), parseInt(m[5], 10), 0, 0);
    }
    m = s.match(/^([A-Za-z]+) (\d{1,2}),? (?:at )?(\d{1,2}):(\d{2}) ?([AaPp][Mm])$/); // no year: this year, or last if that would be in the future
    if (m && monthIndex(m[1]) >= 0) {
      let d = new Date(now.getFullYear(), monthIndex(m[1]), parseInt(m[2], 10), hour24(m[3], m[5]), parseInt(m[4], 10), 0, 0);
      if (d.getTime() > now.getTime() + 86400000) d = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), 0, 0);
      return d;
    }
    m = s.match(/^([A-Za-z]+) (\d{1,2}):(\d{2}) ?([AaPp][Mm])$/);
    if (m) {
      const word = m[1].toLowerCase();
      let back;
      if (word === "today") back = 0;
      else if (word === "yesterday") back = 1;
      else if (DAYS.indexOf(word) >= 0) {
        back = (now.getDay() - DAYS.indexOf(word) + 7) % 7;
        if (back === 0) back = 7; // the same weekday as today means a week ago (messages from today print only a time)
      } else return null;
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
      return atDay(day, hour24(m[2], m[4]), parseInt(m[3], 10));
    }
    m = s.match(/^(\d{1,2}):(\d{2}) ?([AaPp][Mm])$/);
    if (m) return atDay(now, hour24(m[1], m[3]), parseInt(m[2], 10));
    return null;
  }

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // The local wall-clock time as "2026-11-21T17:53:00" (no zone: the app stores local times, as Facebook shows them).
  function toLocalIso(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":00";
  }

  // "Enter, Message sent Friday 3:02pm by Maria: Hello" -> { when: "Friday 3:02pm", who: "Maria", text: "Hello" }.
  // A message with no text (a photo, a sticker) has no ": ..." part, so text is null. Anything else returns null.
  function parseMessageLabel(label) {
    const m = String(label || "").match(/^Enter, Message sent (.+?) by (.+?)(?:: ([\s\S]*))?$/);
    if (!m) return null;
    return { when: clean(m[1]), who: clean(m[2]), text: m[3] == null ? null : m[3].trim() };
  }

  // "$35 - Wayfair L-Shaped Desk" -> { price: 35, title: "Wayfair L-Shaped Desk" }; a line with no price gives price null.
  function parseListingLine(line) {
    const s = clean(line);
    const m = s.match(/^\$\s?(\d[\d,]*)(?:\.\d+)? - (.+)$/);
    if (m) return { price: parseInt(m[1].replace(/,/g, ""), 10), title: m[2] };
    const free = s.match(/^Free - (.+)$/i);
    if (free) return { price: 0, title: free[1] };
    return { price: null, title: s };
  }

  // The price a buyer names: the last "$N" in their messages that is not just the asking price repeated back. Best effort: the
  // app shows it for you to check, and an import never replaces an offer already on file.
  function findOffer(texts, asking) {
    let offer = null;
    for (const text of texts) {
      const re = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const n = parseInt(m[1].replace(/,/g, ""), 10);
        if (n > 0 && n < 100000 && n !== asking) offer = n;
      }
    }
    return offer;
  }

  const STARTED = /started this chat/i;
  // True when `text` holds a line Facebook puts at the very top of a Marketplace chat: "Maria started this chat." for most, and for
  // the other kind of chat (seen 2026-11-30: Shanetra, Estephie) "Maria named the group ..." and "Maria changed the group photo."
  // Once one is on the page, the whole start of the chat has loaded. Pass it the log's text, not one message's.
  function isStartLine(text) {
    return /started this chat|named the group|changed the group photo/i.test(String(text || ""));
  }

  // A buyer's rating, from the accessibility labels on their profile ("an average of 4.8 out of 5 stars", "From 18 reviews").
  // Facebook shows these only for someone who has been rated, so no match means "no rating", not a failure. Both numbers or null.
  function parseRating(labels) {
    let rating = null;
    let count = null;
    for (const raw of labels || []) {
      const label = clean(raw);
      const avg = label.match(/^an average of (\d+(?:\.\d+)?) out of 5/i);
      if (avg) rating = Number(avg[1]);
      const n = label.match(/^from (\d[\d,]*|one) reviews?'?$/i); // "From 17 reviews", or "From one review'" for a buyer with a single review
      if (n) count = /^one$/i.test(n[1]) ? 1 : Number(n[1].replace(/,/g, ""));
    }
    return rating === null || count === null || rating > 5 ? null : { rating, count };
  }

  // Is a buyer's rating still to be read? Only when it never has been (or the last try failed): a rating is refreshed when the
  // conversation is re-read for some other reason (a new message), not on a timer, because a timer would re-open every conversation
  // in the inbox once a week just to look at a number that changes slowly.
  function ratingDue(checkedAt) {
    return typeof checkedAt !== "number";
  }

  // --- a run's unsaved results -------------------------------------------------------------------------------------------
  // A sync keeps what it has read in a "run", which the page writes to browser storage after every conversation, so a reload, a
  // sleep or a lost connection to Sales does not lose it (the panel offers to save what was read, or to carry on).
  const FAIL_STREAK_LIMIT = 5; // conversations in a row that cannot be read before a sync gives up and says so
  const TROUBLE_LIMIT = 2; // times opening one conversation may pull the page off the inbox before it is left alone
  const RATING_TRIES_LIMIT = 3; // failed readings of one buyer's profile before they are marked unavailable and left alone
  const INTERRUPTED_MS = 5 * 60 * 1000; // a run whose page left the inbox this recently is carried on by itself

  function newRun(now) {
    return { startedAt: now, collected: [], readOk: [], ratings: {}, ratingFails: {}, trouble: {} };
  }

  // Remember one conversation that was read: only what the import needs, its skip key, and (when it was looked at) its buyer's rating.
  function addRead(run, keys, result) {
    run.collected.push({ listing: result.listing, askingPrice: result.askingPrice, listingUrl: result.listingUrl, inquiry: result.inquiry });
    run.readOk.push(keys.skip);
    if (result.ratingChecked) run.ratings[keys.rating] = result.rating || null;
    else {
      run.ratingFails = run.ratingFails || {}; // (a run saved by 0.2.7 or earlier has none)
      run.ratingFails[keys.rating] = true;
    }
    return run;
  }

  // {reason: count} -> "159 could not be read: 120 x The conversation did not open, 39 x No messages appeared" (empty when none).
  function failureSummary(counts) {
    const entries = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, e) => sum + e[1], 0);
    if (!total) return "";
    return `${total} could not be read: ` + entries.map(([why, n]) => `${n} x ${why}`).join(", ");
  }

  // Is this chat window the one for the inbox row named `name`? The window's label is "Messages in conversation titled <title>" and the
  // title is "<name> · <listing>", but Facebook sometimes shows the full name in the window where the row shows only the first
  // ("Mia" in the inbox, "Mia Han · Yoga..." in the window), so the name may be followed by more words before the " · ".
  function titleMatches(label, name) {
    const i = (label || "").indexOf(" titled ");
    if (i < 0 || !name) return false;
    const title = label.slice(i + " titled ".length);
    if (title.startsWith(name + " · ")) return true;
    return title.startsWith(name + " ") && title.indexOf(" · ", name.length) > 0;
  }

  // Which conversations could not be read, one per line, so they can be found and looked at: [{name, listing, why, detail?}] -> lines, at most
  // `max` of them and then "and 3 more".
  function failureDetail(list, max = 10) {
    const items = list || [];
    const lines = items.slice(0, max).map((f) => `  ${f.name} · ${f.listing} (${f.why}${f.detail ? ": " + f.detail : ""})`);
    if (items.length > max) lines.push(`  and ${items.length - max} more`);
    return lines.join("\n");
  }

  // When a run is saved: count each buyer whose profile failed to read (a profile that Facebook sends back to the inbox, say, because the
  // account is gone), forget the count for any buyer read fine this time, and give up on a buyer after RATING_TRIES_LIMIT failed saves.
  // `tries` is {ratingKey: failed saves so far}. Returns the new tries and the keys given up on, which the caller stores as
  // {at, unavailable: true} so they are no longer due and no longer opened.
  function settleRatingTries(tries, run) {
    const next = { ...(tries || {}) };
    const read = run.ratings || {};
    const gaveUp = [];
    for (const key of Object.keys(read)) delete next[key];
    for (const key of Object.keys(run.ratingFails || {})) {
      if (Object.prototype.hasOwnProperty.call(read, key)) continue;
      next[key] = (next[key] || 0) + 1;
      if (next[key] >= RATING_TRIES_LIMIT) {
        gaveUp.push(key);
        delete next[key];
      }
    }
    return { tries: next, gaveUp };
  }

  // What was stored about a buyer's rating after an earlier save: undefined when it was never read (so it is still due), null when the
  // buyer was looked at and has none, else {rating, count}. A full re-read uses this to skip profiles it already knows, for a
  // conversation that has not changed.
  function storedRating(entry) {
    if (!entry || typeof entry.at !== "number") return undefined;
    return typeof entry.rating === "number" && typeof entry.count === "number" ? { rating: entry.rating, count: entry.count } : null;
  }

  // The preview line about ratings that could not be read: why (counts by reason, like failureSummary), and which of them will be tried
  // again. A buyer whose rating is already on file keeps it and is not tried again until the conversation changes; only a buyer never
  // read is retried at the next sync. `reasons` is {reason: count}; `onFile` is how many of the failures already had a rating stored.
  function ratingFailureNote(reasons, onFile) {
    const entries = Object.entries(reasons || {}).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, e) => sum + e[1], 0);
    if (!total) return "";
    const kept = Math.min(onFile || 0, total);
    const retry = total - kept;
    let text = `${total} buyers' ratings could not be read: ` + entries.map(([why, n]) => `${n} x ${why}`).join(", ") + ".";
    if (retry && kept) text += ` ${retry} will be tried again next time; ${kept} keep the rating already on file.`;
    else if (retry) text += " They will be tried again next time.";
    else text += " They keep the rating already on file.";
    return text;
  }

  // A conversation whose opening took the page off the inbox (or killed it) is counted; after TROUBLE_LIMIT it is not opened again.
  function noteTrouble(run, key) {
    run.trouble = run.trouble || {};
    run.trouble[key] = (run.trouble[key] || 0) + 1;
    return run.trouble[key];
  }
  function troubled(run, key) {
    return ((run.trouble || {})[key] || 0) >= TROUBLE_LIMIT;
  }

  // Was a run still going a moment ago? `active` is what the page writes just before it opens each conversation and clears when a run ends,
  // so finding one that is recent on a page load means the page was taken away from a sync (it was not stopped, finished or discarded).
  function interrupted(active, now) {
    return !!active && typeof active.at === "number" && now - active.at >= 0 && now - active.at <= INTERRUPTED_MS;
  }

  // Everything one thread says, as the Sales app's import wants it. `messages` are parseMessageLabel results in the order shown.
  // Returns { inquiry, skipped } where skipped counts messages whose time we could not read.
  function buildInquiry(args) {
    const { name, messages, now, asking, threadId, rating } = args;
    let skipped = 0;
    let started = null;
    let earliestBuyer = null;
    let replied = false;
    const buyerTexts = [];
    for (const message of messages) {
      const when = parseWhen(message.when, now);
      if (when === null) {
        skipped += 1;
        continue;
      }
      const fromMe = message.who.toLowerCase() === "you";
      if (fromMe) {
        if (message.text) replied = true;
        continue;
      }
      if (message.text && STARTED.test(message.text)) {
        if (started === null || when < started) started = when;
        continue;
      }
      if (earliestBuyer === null || when < earliestBuyer) earliestBuyer = when;
      if (message.text) buyerTexts.push(message.text);
    }
    // The queue is first-message-first: the buyer's earliest message. The 'started this chat' line is only the fallback, for a
    // thread that shows no message of theirs (it can carry a different time from the first message).
    const first = earliestBuyer || started;
    if (first === null) return { inquiry: null, skipped };
    const note = clean(buyerTexts.join(" / ")).slice(0, 300);
    const inquiry = { buyer_name: name, first_asked_at: toLocalIso(first), replied };
    const offer = findOffer(buyerTexts, asking);
    if (offer !== null) inquiry.offer = offer;
    if (note) inquiry.note = note;
    if (rating) {
      inquiry.buyer_rating = rating.rating;
      inquiry.buyer_rating_count = rating.count;
    }
    if (threadId) {
      inquiry.thread_key = String(threadId);
      inquiry.chat_url = "https://www.facebook.com/messages/t/" + threadId + "/";
    }
    return { inquiry, skipped };
  }

  // A short fingerprint of what a row in the inbox says (name, listing, last message), so a thread that has not changed since the
  // last sync is not opened again. Left out: "Unread" (opening a thread changes that and nothing else) and the row's time label
  // ("7:25 PM", then "Fri", then a date), which Facebook rewrites as days pass and would make every idle thread look new. A new
  // message changes the last-message line, so nothing is missed. A row we cannot take apart keeps all its lines, time included.
  function fingerprint(rowText) {
    const raw = String(rowText || "").split("\n");
    const row = parseRowLines(raw);
    const lines = row ? [row.name, row.listing, row.preview] : raw.map(clean).filter((l) => l && l !== "Unread");
    const text = lines.join("|");
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }

  // Group inquiries by listing into the shape of POST /api/import.
  function buildImport(threads) {
    const byTitle = new Map();
    for (const t of threads) {
      if (!t.inquiry) continue;
      if (!byTitle.has(t.listing)) {
        const item = { title: t.listing, inquiries: [] };
        if (t.askingPrice != null) item.asking_price = t.askingPrice;
        if (t.listingUrl) item.listing_url = t.listingUrl;
        byTitle.set(t.listing, item);
      }
      byTitle.get(t.listing).inquiries.push(t.inquiry);
    }
    return { items: Array.from(byTitle.values()) };
  }

  root.SalesParse = { isStartLine, clean, splitTitle, parseRowLines, parseWhen, toLocalIso, parseMessageLabel, parseListingLine, findOffer, buildInquiry, fingerprint, buildImport, parseRating, ratingDue, storedRating, settleRatingTries, RATING_TRIES_LIMIT, ratingFailureNote, FAIL_STREAK_LIMIT, TROUBLE_LIMIT, INTERRUPTED_MS, newRun, addRead, titleMatches, failureSummary, failureDetail, noteTrouble, troubled, interrupted };
})(typeof self !== "undefined" ? self : globalThis);
