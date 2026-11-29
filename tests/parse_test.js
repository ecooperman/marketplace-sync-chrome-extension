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
test("a thread: the first ask is when the buyer started the chat, a reply from you sets replied, and the link comes from the thread id", () => {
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
test("a thread with no started-chat line falls back to the buyer's earliest message; one you never answered is not replied", () => {
  const r = P.buildInquiry({
    name: "Sam", now: NOW, asking: null, threadId: null,
    messages: [msg("Today 9:05 AM", "Sam", "Is this available?"), msg("Friday 3:02pm", "Sam", "Hello?")],
  });
  eq(r.inquiry.first_asked_at, "2026-11-27T15:02:00");
  eq(r.inquiry.replied, false);
  eq(r.inquiry.thread_key, undefined);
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
