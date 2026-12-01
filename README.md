# Marketplace Sync

A small Chrome extension that reads your Facebook Marketplace **Selling** inbox and sends it to the [Sales app](../../sales):
for each thing you are selling, who asked about it, **in what order**, any price they named, and a link back to the chat. It
is how the Sales app stays current without you opening every conversation.

It is **read-only**. See "What it does and does not do" below.

## Set it up (once)

The Sales app's **Extension** page (`/extension.html`, in its menu) has the download and the full step-by-step for installing,
connecting and using this, written for anyone using it. This README keeps the technical detail.

1. **Load it.** `chrome://extensions` -> turn on Developer mode -> Load unpacked -> choose this folder. Do this in the Chrome
   profile where you are signed in to Facebook **and** to Sales (`https://sell.evancooperman.com`).
2. **Let the Sales server accept it.** The server refuses any change that does not come from its own pages (a guard against other
   sites making your browser change things), and an extension is not one of its pages, so its address must be listed. This
   extension's address never changes (the manifest pins it):

   ```
   chrome-extension://nnldcaihgiilipfhnfmkfmdijfpjjohd
   ```

   On the droplet, in `/etc/personal-apps/shared.env`, add it to `CSRF_TRUSTED_ORIGINS` (a comma-separated list; if the line
   already holds the Web Capture extension's address, put a comma and this one after it):

   ```
   CSRF_TRUSTED_ORIGINS=chrome-extension://<web capture's id>,chrome-extension://nnldcaihgiilipfhnfmkfmdijfpjjohd
   ```

   then `sudo systemctl restart sales`. (Every app reads that file, so restart the others too if you want the same extension to
   reach them; Sales is the only one this extension talks to.)
3. **Check it.** Click the extension's icon -> "Check the connection to Sales". It says "Connected" when you are signed in to
   Sales as an administrator and the server accepts the extension. It saves nothing.

## Use it

1. Click the icon -> "Open the Selling inbox" (or go to `facebook.com/marketplace/inbox` yourself and choose the **Selling** tab).
   A small **Sync to Sales** panel appears at the bottom left.
2. Click **Sync**. It loads the whole inbox, then opens each conversation that is new or has changed since your last sync (or whose
   buyer's rating has never been read), one at a time, several seconds each. A conversation counts as changed when its last
   message does, not when Facebook rewrites the time shown beside it. **Keep that window visible** (it can sit behind your work, but not minimized, covered or on another tab: Chrome slows or freezes a hidden tab) **and keep the computer awake**: when the Mac sleeps or the display turns off, Chrome stops running pages and the sync pauses until you are back. `caffeinate -di` in Terminal holds sleep off until you press Ctrl+C. The first sync
   reads every conversation, so with a couple of hundred it takes ten minutes or more; later syncs read only what changed.
3. It then asks the Sales app what it would do and shows you: "Ready to save: 6 new people, 0 new listings, 181 already known".
   Nothing has been saved yet. Click **Save to Sales**, or **Discard**.
   Save remembers every conversation it has read, so the next sync skips them. It never forgets one because it was not on screen at the time (before 0.2.13 it did, so a run that loaded only part of the inbox made the next sync read about 130 conversations again).
4. "Read every conversation again" re-reads every conversation, not just what changed. It does not open a buyer's profile again when their rating is already on file and their conversation has not changed (a full re-read of 190 conversations once opened every profile again, and 99 of them failed to open).

**Stop** ends the reading early; what was read so far can still be saved. A conversation that could not be read is retried next
time.

**Nothing is lost to a reload, a sleep or a lost connection.** Each conversation read is written to the browser's storage as it is
read. If the page is reloaded, the run is stopped, or Sales cannot be reached, the panel offers **Review and save** for what was
read (or **Sync** to carry on with only the conversations not yet read, or **Discard**). Asking Sales for a preview or to save gives
up after 45 seconds with a plain message and a **Try again** that keeps the results; a page whose extension was reloaded under it says
so (reload the Facebook page). **If five conversations in a row cannot be read** the sync stops, says why (for example "did not open"),
and shows what it had read, rather than waiting out the rest of the inbox. The preview also lists how many conversations failed and why.

**When Facebook takes the page off the inbox.** For some buyers, **View buyer** loads their profile as a page of its own instead of a
window over the inbox, which ends the sync with the page it ran on. The extension writes down which conversation it is reading before it
opens each one, so the next page load knows. On that profile page it reads the rating off the page (the same labels the window has),
records it, and goes back with the browser's Back button (it clicks nothing there). Back on the inbox, if the Selling tab is showing it
carries on by itself, re-reading that conversation without opening the profile again; if not, it says so and waits for you to press
**Sync**. When the profile opens as a page without leaving the document (this script keeps running), it reads the rating off that page the same way, then goes back. If a buyer's profile cannot be read on three saves in a row (Facebook sends it back to the inbox when the account is gone), the buyer is marked unavailable, said so after saving, and their profile is not opened again (a full re-read tries once more; a rating read later clears the mark). The preview names each conversation that could not be read, and each buyer whose rating could not (up to ten of each), so you can look at it yourself (a chat window counts as the right one when its title starts with the row's name, even if it shows the full name where the row shows only the first); for one that never opens it also says what was on screen (the title looked for, and any chat windows that were open instead). A conversation whose opening takes the page off the inbox twice is skipped and listed in the preview ("Opening it took
Facebook off the inbox"). Whenever a run stops, the panel says which conversation it was reading.

## What it gets, and how Sales uses it

| From Facebook | In Sales |
|---|---|
| the buyer's first name and the listing's title | the person, under that item (an item is matched by its title) |
| the time of the buyer's first message (the "started this chat" line is used only when no message of theirs shows) | the order people asked in (first to ask is first) |
| whether you replied | "replied" |
| a `$` amount in the buyer's messages (the last one, unless it is just the asking price) | their offer, **only if none is on file yet**; check it, it is a guess |
| the buyer's messages (first 300 characters) | the note, **only for a new person** |
| the chat's address (`/messages/t/<id>`) | the "Open chat" link on the person; also how a person is recognised next time |
| the listing's address and price | the listing's link and asking price (a price is only filled in when there is none) |
| the buyer's Facebook rating (average out of 5, and how many ratings), from their profile | the "★ 4.8 (18)" badge on the person; **replaced** by each new reading, since it is Facebook's number, not yours |

**Ratings are read sparingly.** Reading one means opening the buyer's profile (one more click and close per conversation), so a
buyer's rating is read the first time their conversation is read, and again only when that conversation is opened anyway because it
changed (a new message). There is no timer: a weekly recheck would re-open every conversation in the inbox once a week. A rating that
could not be read is listed in the preview with the reason ("The buyer's profile did not open", or "... opened as a page, not a window"); one never read before is retried at the next sync, one with a rating already on file keeps it. Facebook shows a rating only for
people who have been rated, so many buyers have none and show no badge. A listing already marked pending or sold has no "View
buyer" link in its chat, so those buyers' ratings cannot be read. The first sync after upgrading to this version re-opens every
conversation once to read ratings.

## How the order is worked out

A person's place in an item's queue comes from `first_asked_at`: the time of the buyer's **first message** in the chat (the "started
this chat" line is used only when none of their messages shows). Facebook does not print a date beside each message, it prints
wording: a full date for older messages, a weekday ("Friday 3:02pm") for the last week, "Yesterday", "Today" or just a time. The
extension works the date out from the day of the sync: a bare time or "Today" is today, "Yesterday" the day before, a weekday the most
recent such day before today (the same weekday as today is read as a week ago). Checked on the live page 2026-11-30: a message from an earlier day carries its full date in the hidden label ("November 21, 2026, 9:27 PM"),
and only today's carry a bare time; labels from the last week use the weekday ("Sunday 5:59pm", seen in the same run). Limits to know about:

- the time is to the minute, and two buyers in the same minute are ordered by the order they were saved, not by who wrote first;
- a later sync moves a person's time **earlier** when it reads an earlier first message, and never later (so a hand edit to an earlier time stays); "Read every conversation again" re-reads every chat, so one pass corrects every buyer saved with a late time;
- a long chat opens with only its latest messages, so before reading it the extension scrolls the chat window up until a start line is on the page ("<name> started this chat", or "<name> named the group" for the other kind of chat, seen 2026-11-30) (found 2026-11-30: before 0.2.11 it scrolled the whole page instead, so a long chat's first message was read late). If no start line shows and the chat is still loading after a minute, the conversation is listed as "The start of the chat did not load" and left for the next sync rather than saved with a wrong time; if nothing more loads and no spinner shows, the earliest message on the page is taken as the first;
- if a buyer is in the wrong place, the "asked" field on that person in Sales can be edited by hand.

Syncing again **never changes** a person's status, note, pickup time or an offer already on file (the only thing it moves is their first-asked time, and only earlier), and never creates a second
copy of someone it has seen: a person is recognised by the chat's address, or (for those loaded before this extension existed)
by their name, listing and first-message time.

## What it does and does not do

It runs only on `facebook.com/marketplace/*`. On the Selling inbox it **clicks exactly five things**: a conversation in the list
(to open it, as you would), the popup's **Chat settings** button (to read the "Open in Messenger" address from the menu, which it
only reads), the popup's **View buyer** link (opens their profile over the inbox, to read the rating), that profile's **Close**
button, and **Close chat**. (It also presses the browser's own Back, only to leave a profile that opened as a page.) The code refuses to click anything else (`press()` in `content/sync.js`). It never types, never
sends or drafts a message, never touches Archive, Delete, Block or Report, and never opens a personal (non-Marketplace)
conversation. Opening a conversation marks it read, as it would for you.

Its only network call is to your Sales app (`background.js`), and only when you click Save or Check. Nothing is sent to anyone else.

**Risks, said plainly.** Meta's terms prohibit automated collection from Facebook, and an account that looks automated can be
limited. This keeps to the pace of a person (a pause between conversations, only what changed) but that does not make it
permitted. Facebook also changes its page markup often; when it does, this stops working or, worse, reads wrongly, which is why
it shows you what it found before saving. If a sync reports many conversations "could not be read", the page changed and the
selectors in `content/sync.js` need updating.

## Options

The icon -> Options sets where your Sales app is (default `https://sell.evancooperman.com`). To try a local copy, use
`http://127.0.0.1:8100`; Chrome asks you to allow that address when you save. Use the local server only with your dev user.

## Releasing a new version

The Sales app serves the newest zip in its own `extension/` folder on that page. After changing the extension:

1. Bump `"version"` in `manifest.json` (the zip is named after it; a released version's zip must not change).
2. Commit and push this repo (`release.py` refuses to run with uncommitted files).
3. `python3 release.py` here: builds `marketplace-sync-extension-<version>.zip` into `../../sales/extension/` (older zips there are removed),
   checks the zip holds exactly the tracked files the extension needs (no README, tests or release scripts), runs the Sales
   repo's extension tests, and prints the commit block for the Sales repo.
4. Commit and push the Sales repo.

`python3 package.py --to <folder>` builds just the zip.

## Tests

The parsing (dates, messages, offers, the shape sent to Sales) is in `lib/parse.js` and is tested without a browser. There is no
Node on this machine, so the tests run on macOS's built-in JavaScript:

```bash
cd ~/code/personal-projects/chrome-extensions/marketplace-sync-chrome-extension && osascript -l JavaScript tests/run.js
```

The page-reading code (`content/sync.js`) can only be tried against the real page; run a sync and read the preview before saving.
