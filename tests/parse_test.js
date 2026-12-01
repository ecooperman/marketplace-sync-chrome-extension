// Run with:  osascript -l JavaScript tests/run.js   (no node needed on this machine; see README)
const P = SalesParse;
const NOW = new Date(2026, 10, 28, 18, 0, 0); // Saturday 28 Nov 2026, 6 pm local

test("a full date, as Facebook prints older messages", () => {
  eq(P.toLocalIso(P.parseWhen("November 21, 2026, 5:53 PM", NOW)), "2026-11-21T17:53:00");
});
test("a weekday means the most recent one", () => {
  eq(P.toLocalIso(P.parseWhen("Friday 3:02pm", NOW)), "2026-11-27T15:02:00");
  eq(P.toLocalIso(P.parseWhen("Monday 9:30am", NOW)), "2026-11-23T09:30:00");
});
test("the same weekday as today means a week ago, since today prints only a time", () => {
  eq(P.toLocalIso(P.parseWhen("Saturday 11:57am", NOW)), "2026-11-21T11:57:00");
});
test("today, yesterday and a bare time", () => {
  eq(P.toLocalIso(P.parseWhen("Today 9:05 AM", NOW)), "2026-11-28T09:05:00");
  eq(P.toLocalIso(P.parseWhen("Yesterday 10:00pm", NOW)), "2026-11-27T22:00:00");
  eq(P.toLocalIso(P.parseWhen("3:02pm", NOW)), "2026-11-28T15:02:00");
});
test("12 am is just after midnight and 12 pm is noon", () => {
  eq(P.toLocalIso(P.parseWhen("Friday 12:05 AM", NOW)), "2026-11-27T00:05:00");
  eq(P.toLocalIso(P.parseWhen("Friday 12:30 PM", NOW)), "2026-11-27T12:30:00");
});
test("a date with no year is this year, or last year when it would be in the future", () => {
  eq(P.toLocalIso(P.parseWhen("Nov 21, 5:53 PM", NOW)), "2026-11-21T17:53:00");
  eq(P.toLocalIso(P.parseWhen("December 20 at 8:00 AM", NOW)), "2025-12-20T08:00:00");
});
test("wording we do not know gives null rather than a guess", () => {
  eq(P.parseWhen("Someday soon", NOW), null);
  eq(P.parseWhen("", NOW), null);
});

test("a message label is split into when, who and text, even when the text has commas and the word by", () => {
  const m = P.parseMessageLabel("Enter, Message sent November 21, 2026, 5:53 PM by Vanessa: Hi, is this still here? Picked up by 5");
  eq(m.when, "November 21, 2026, 5:53 PM");
  eq(m.who, "Vanessa");
  eq(m.text, "Hi, is this still here? Picked up by 5");
});
test("a message with no text (a photo) has null text; other labels are not messages", () => {
  eq(P.parseMessageLabel("Enter, Message sent Friday 3:02pm by Maria").text, null);
  eq(P.parseMessageLabel("At Friday 3:02pm, Maria: Hello"), null);
});

test("splitting a row title", () => {
  const t = P.splitTitle("Maria · Yoga/Foam Roller Exercise Storage");
  eq(t.name, "Maria");
  eq(t.listing, "Yoga/Foam Roller Exercise Storage");
  eq(P.splitTitle("No separator"), null);
});
test("a row's lines: name, listing, last message and time; unread and spacer lines are ignored", () => {
  const r = P.parseRowLines(["Unread", "Maria", " ", " \u00b7 Yoga/Foam Roller Exercise Storage", "Maria is waiting for your response.", "6:06 PM"]);
  eq(r.name, "Maria");
  eq(r.listing, "Yoga/Foam Roller Exercise Storage");
  eq(r.preview, "Maria is waiting for your response.");
  eq(r.time, "6:06 PM");
  eq(P.parseRowLines(["Someone", "no listing here"]), null);
});
test("a listing line with a price, free, or nothing", () => {
  eq(JSON.stringify(P.parseListingLine("$35 - Wayfair L-Shaped Desk")), '{"price":35,"title":"Wayfair L-Shaped Desk"}');
  eq(JSON.stringify(P.parseListingLine("$1,200 - Couch")), '{"price":1200,"title":"Couch"}');
  eq(JSON.stringify(P.parseListingLine("Free - Boxes")), '{"price":0,"title":"Boxes"}');
  eq(P.parseListingLine("Just a title").price, null);
});

test("an offer is the last dollar amount a buyer names, ignoring the asking price repeated back", () => {
  eq(P.findOffer(["Would you take $20?"], 35), 20);
  eq(P.findOffer(["Is the $35 price firm?"], 35), null);
  eq(P.findOffer(["How about $15", "ok $18 then"], 35), 18);
  eq(P.findOffer(["Pick up at 5, thanks"], 35), null);
  eq(P.findOffer(["I'll give you $1,000"], 35), 1000);
});

function msg(when, who, text) {
  return { when, who, text };
}
test("a thread: the first ask is the time of the buyer's first message, a reply from you sets replied, and the link comes from the thread id", () => {
  const r = P.buildInquiry({
    name: "Maria",
    now: NOW,
    asking: 35,
    threadId: "1234567890123456",
    messages: [
      msg("Friday 3:02pm", "Maria", "Maria started this chat."),
      msg("Friday 3:02pm", "Maria", "Hey Evan, I'd love this. Could you do $25?"),
      msg("Friday 4:00pm", "You", "Yes it is available"),
    ],
  });
  eq(r.skipped, 0);
  eq(r.inquiry.buyer_name, "Maria");
  eq(r.inquiry.first_asked_at, "2026-11-27T15:02:00");
  eq(r.inquiry.replied, true);
  eq(r.inquiry.offer, 25);
  eq(r.inquiry.thread_key, "1234567890123456");
  eq(r.inquiry.chat_url, "https://www.facebook.com/messages/t/1234567890123456/");
  eq(r.inquiry.note, "Hey Evan, I'd love this. Could you do $25?");
});
test("the first ask is the buyer's first message, even when the started-this-chat line carries a different time", () => {
  const r = P.buildInquiry({
    name: "Lee", now: NOW, asking: null, threadId: null,
    messages: [msg("Friday 3:30pm", "Lee", "Lee started this chat."), msg("Friday 3:02pm", "Lee", "Is this still available?")],
  });
  eq(r.inquiry.first_asked_at, "2026-11-27T15:02:00");
});
test("a thread with only a started-chat line falls back to that line's time", () => {
  const r = P.buildInquiry({ name: "Kim", now: NOW, asking: null, threadId: null, messages: [msg("Friday 3:30pm", "Kim", "Kim started this chat.")] });
  eq(r.inquiry.first_asked_at, "2026-11-27T15:30:00");
});
test("a thread with no started-chat line falls back to the buyer's earliest message; one you never answered is not replied", () => {
  const r = P.buildInquiry({
    name: "Sam", now: NOW, asking: null, threadId: null,
    messages: [msg("Today 9:05 AM", "Sam", "Is this available?"), msg("Friday 3:02pm", "Sam", "Hello?")],
  });
  eq(r.inquiry.first_asked_at, "2026-11-27T15:02:00");
  eq(r.inquiry.replied, false);
  eq(r.inquiry.thread_key, undefined);
});
test("isStartLine recognises the first line of a Marketplace chat, whoever started it", () => {
  eq(P.isStartLine("Maria started this chat."), true);
  eq(P.isStartLine("You started this chat."), true);
  eq(P.isStartLine("Shanetra named the group Shanetra - Clothing Storage. Shanetra changed the group photo."), true);
  eq(P.isStartLine("Is this still available?"), false);
  eq(P.isStartLine(null), false);
});
test("messages whose time cannot be read are counted, and a thread with none readable gives no inquiry", () => {
  const r = P.buildInquiry({ name: "X", now: NOW, asking: null, threadId: null, messages: [msg("Someday", "X", "hi")] });
  eq(r.skipped, 1);
  eq(r.inquiry, null);
});

test("a row fingerprint ignores Unread but changes with the last message", () => {
  const a = P.fingerprint("Unread\nMaria · Yoga\nMaria is waiting\n6:06 PM");
  eq(a, P.fingerprint("Maria · Yoga\nMaria is waiting\n6:06 PM"));
  eq(a === P.fingerprint("Maria · Yoga\nMaria replied\n6:10 PM"), false);
  // the time label is not part of it: Facebook rewrites it as days pass, and an idle thread has not changed
  eq(P.fingerprint("Maria\n · Yoga\nMaria is waiting\n6:06 PM"), P.fingerprint("Maria\n · Yoga\nMaria is waiting\nFri"));
  eq(P.fingerprint("Maria\n · Yoga\nMaria is waiting\n6:06 PM"), P.fingerprint("Unread\nMaria\n · Yoga\nMaria is waiting\nNov 21"));
  eq(P.fingerprint("Maria\n · Yoga\nMaria is waiting\n6:06 PM") === P.fingerprint("Maria\n · Yoga\nMaria replied\n6:06 PM"), false);
});

test("the import groups people under their listing", () => {
  const out = P.buildImport([
    { listing: "Desk", askingPrice: 35, listingUrl: "https://www.facebook.com/marketplace/item/1/", inquiry: { buyer_name: "A", first_asked_at: "2026-11-27T15:02:00", replied: false } },
    { listing: "Desk", askingPrice: 35, listingUrl: null, inquiry: { buyer_name: "B", first_asked_at: "2026-11-27T16:02:00", replied: true } },
    { listing: "Lamp", askingPrice: null, listingUrl: null, inquiry: null },
  ]);
  eq(out.items.length, 1);
  eq(out.items[0].asking_price, 35);
  eq(out.items[0].inquiries.length, 2);
});

test("a buyer's rating is read from the profile's labels: the average and how many ratings", () => {
  const r = P.parseRating(["Close", "Follow", "an average of 4.8 out of 5 stars'", "From 18 reviews", "Search listings"]);
  eq(r.rating, 4.8);
  eq(r.count, 18);
  eq(P.parseRating(["an average of 5 out of 5 stars", "From 1 review"]).count, 1);
  eq(P.parseRating(["an average of 4.5 out of 5 stars", "From 1,204 reviews"]).count, 1204);
});

test("no rating labels, or only half of them, mean no rating rather than a guess", () => {
  eq(P.parseRating(["Close", "Follow", "View profile"]), null);
  eq(P.parseRating(["From 18 reviews"]), null);
  eq(P.parseRating(["an average of 4.8 out of 5 stars"]), null);
  eq(P.parseRating(["an average of 9 out of 5 stars", "From 3 reviews"]), null);
  eq(P.parseRating(null), null);
});

test("a rating is read until it has been, and is never due again on a timer", () => {
  const now = Date.UTC(2026, 10, 28);
  const day = 24 * 60 * 60 * 1000;
  eq(P.ratingDue(undefined), true); // never read, or the last try failed
  eq(P.ratingDue(now), false);
  eq(P.ratingDue(now - 400 * day), false); // a year old is still on file: it refreshes when the conversation does
  eq(P.RATING_RECHECK_MS, undefined);
});

test("a thread carries the buyer's rating into the import, and leaves it out when there is none", () => {
  const base = { name: "Samuel", now: NOW, asking: 35, threadId: "99", messages: [msg("Friday 3:02pm", "Samuel", "Samuel started this chat.")] };
  const rated = P.buildInquiry({ ...base, rating: { rating: 4.8, count: 18 } }).inquiry;
  eq(rated.buyer_rating, 4.8);
  eq(rated.buyer_rating_count, 18);
  const plain = P.buildInquiry({ ...base, rating: null }).inquiry;
  eq("buyer_rating" in plain, false);
  eq("buyer_rating_count" in plain, false);
});

test("a run keeps only what the import needs, and a rating only when the profile was looked at", () => {
  const run = P.newRun(1000);
  P.addRead(run, { skip: "ab:0", rating: "Maria · Yoga" }, { listing: "Yoga", askingPrice: 20, listingUrl: "u", inquiry: { buyer_name: "Maria" }, ratingChecked: true, rating: { rating: 4.8, count: 18 }, messageCount: 9 });
  P.addRead(run, { skip: "cd:0", rating: "Sam · Yoga" }, { listing: "Yoga", askingPrice: 20, listingUrl: "u", inquiry: { buyer_name: "Sam" }, ratingChecked: true, rating: null });
  P.addRead(run, { skip: "ef:0", rating: "Zed · Lamp" }, { listing: "Lamp", askingPrice: null, listingUrl: null, inquiry: { buyer_name: "Zed" }, ratingChecked: false });
  eq(run.startedAt, 1000);
  eq(JSON.stringify(run.readOk), JSON.stringify(["ab:0", "cd:0", "ef:0"]));
  eq(JSON.stringify(run.ratings), JSON.stringify({ "Maria · Yoga": { rating: 4.8, count: 18 }, "Sam · Yoga": null })); // Zed's was not checked, so it is not recorded
  eq(Object.keys(run.collected[0]).sort().join(","), "askingPrice,inquiry,listing,listingUrl");
  eq(JSON.stringify(JSON.parse(JSON.stringify(run))), JSON.stringify(run)); // it survives being written to browser storage
});

test("failures are summed up by reason, most common first", () => {
  eq(P.failureSummary({}), "");
  eq(P.failureSummary({ "No messages appeared": 39, "The conversation did not open": 120 }), "159 could not be read: 120 x The conversation did not open, 39 x No messages appeared");
  eq(P.FAIL_STREAK_LIMIT, 5);
});

test("a buyer with one review reads as a count of one", () => {
  const one = P.parseRating(["an average of 5 out of 5 stars'", "From one review'", "5 out of 5 stars, From one review'"]);
  eq(JSON.stringify(one), JSON.stringify({ rating: 5, count: 1 }));
  const many = P.parseRating(["an average of 4.6 out of 5 stars'", "From 17 reviews", "5 out of 5 stars, From one review'", "4 out of 5 stars, From one review'"]);
  eq(JSON.stringify(many), JSON.stringify({ rating: 4.6, count: 17 })); // the single reviews listed below do not count as the total
});

test("a conversation that keeps pulling the page off the inbox is left alone after two tries", () => {
  const run = P.newRun(1);
  eq(P.troubled(run, "ab:0"), false);
  P.noteTrouble(run, "ab:0");
  eq(P.troubled(run, "ab:0"), false);
  P.noteTrouble(run, "ab:0");
  eq(P.troubled(run, "ab:0"), true);
  eq(P.troubled(run, "cd:0"), false);
  eq(P.troubled({ collected: [] }, "ab:0"), false); // a run saved by 0.2.2 has no trouble list
});

test("a run counts as interrupted only when it was going a few minutes ago", () => {
  const now = 10 * 60 * 1000;
  eq(P.interrupted(null, now), false);
  eq(P.interrupted({ at: now - 1000 }, now), true);
  eq(P.interrupted({ at: now - 6 * 60 * 1000 }, now), false);
  eq(P.interrupted({ at: now + 5000 }, now), false); // from the future: not trusted
  eq(P.interrupted({}, now), false);
});

test("a stored rating is undefined when never read, null when the buyer has none, else the numbers", () => {
  eq(P.storedRating(undefined), undefined);
  eq(P.storedRating({}), undefined);
  eq(JSON.stringify(P.storedRating({ at: 5 })), "null");
  eq(JSON.stringify(P.storedRating({ at: 5, rating: 4.8, count: 18 })), JSON.stringify({ rating: 4.8, count: 18 }));
  eq(JSON.stringify(P.storedRating({ rating: 4.8, count: 18 })), undefined); // no time: the last try failed
});

test("the rating failure note says why, and which will be tried again", () => {
  eq(P.ratingFailureNote({}, 0), "");
  eq(P.ratingFailureNote({ "The buyer's profile did not open": 3 }, 0), "3 buyers' ratings could not be read: 3 x The buyer's profile did not open. They will be tried again next time.");
  eq(P.ratingFailureNote({ a: 1, b: 4 }, 5), "5 buyers' ratings could not be read: 4 x b, 1 x a. They keep the rating already on file.");
  eq(P.ratingFailureNote({ a: 5 }, 2), "5 buyers' ratings could not be read: 5 x a. 3 will be tried again next time; 2 keep the rating already on file.");
});

test("failed conversations are named, with a cap", () => {
  eq(P.failureDetail([]), "");
  eq(P.failureDetail([{ name: "Maria", listing: "Yoga mat", why: "The conversation did not open" }]), "  Maria · Yoga mat (The conversation did not open)");
  eq(P.failureDetail([{ name: "Mia", listing: "Mat", why: "The conversation did not open", detail: "no chat window opened" }]), "  Mia · Mat (The conversation did not open: no chat window opened)");
  const many = Array.from({ length: 12 }, (_, i) => ({ name: "N" + i, listing: "L", why: "w" }));
  const lines = P.failureDetail(many).split("\n");
  eq(lines.length, 11);
  eq(lines[10], "  and 2 more");
});

test("a chat window matches its inbox row even when it shows the full name", () => {
  const label = (title) => "Messages in conversation titled " + title;
  eq(P.titleMatches(label("Mia · Yoga mat"), "Mia"), true);
  eq(P.titleMatches(label("Mia Han · Yoga/Foam Roller Exercise Storage"), "Mia"), true);
  eq(P.titleMatches(label("Miami Bob · Yoga mat"), "Mia"), false); // a different first name
  eq(P.titleMatches(label("Sam · Mia lamp"), "Mia"), false); // the name must be the start, not in the listing
  eq(P.titleMatches(label("Mia Han"), "Mia"), false); // no listing part
  eq(P.titleMatches("Messages in conversation with Mia", "Mia"), false);
  eq(P.titleMatches(null, "Mia"), false);
});

test("a buyer whose profile keeps failing is given up on after three saves, and a good reading clears the count", () => {
  let tries = {};
  const fail = (key) => ({ ratings: {}, ratingFails: { [key]: true } });
  let r = P.settleRatingTries(tries, fail("Julia · Yoga"));
  eq(JSON.stringify(r), JSON.stringify({ tries: { "Julia · Yoga": 1 }, gaveUp: [] }));
  r = P.settleRatingTries(r.tries, fail("Julia · Yoga"));
  eq(r.tries["Julia · Yoga"], 2);
  r = P.settleRatingTries(r.tries, fail("Julia · Yoga"));
  eq(JSON.stringify(r), JSON.stringify({ tries: {}, gaveUp: ["Julia · Yoga"] }));
  r = P.settleRatingTries({ "Sam · Lamp": 2 }, { ratings: { "Sam · Lamp": { rating: 4, count: 2 } }, ratingFails: {} });
  eq(JSON.stringify(r), JSON.stringify({ tries: {}, gaveUp: [] }));
  r = P.settleRatingTries(undefined, { ratings: {}, ratingFails: undefined }); // an old run
  eq(JSON.stringify(r), JSON.stringify({ tries: {}, gaveUp: [] }));
  const run = P.newRun(1);
  P.addRead(run, { skip: "a:0", rating: "Zed · Lamp" }, { listing: "Lamp", inquiry: { buyer_name: "Zed" }, ratingChecked: false });
  eq(JSON.stringify(run.ratingFails), JSON.stringify({ "Zed · Lamp": true }));
});
