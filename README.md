# AI Receptionist: Vapi build export

Exported 2026-12-07 (read-only GETs) from our live assistant "Laureline - Vallarian". Secrets, ids, the calendar id, the phone number and the webhook URL are replaced by placeholders. Not exported: the Make summary scenario (it lives in another Make org our connection cannot read) and the knowledge-base file content (the client uploads their own).

## Files (`vapi-export/`)
| File | What it is |
|---|---|
| `assistant.json` | The assistant: gpt-4o-mini, Azure `en-GB-SoniaNeural`, Deepgram nova-3, system prompt, first message, 300 s max, `serverMessages: ["end-of-call-report"]`, `server.url`. The prompt and first message are OUR business copy: rewrite them per client. |
| `tool-google-calendar-availability.json` | `checkAvailability` (type `google.calendar.availability.check`) |
| `tool-google-calendar-event-create.json` | `bookDiscoveryCall` (type `google.calendar.event.create`) |
| `tool-knowledge-query.json` | `vallarian_knowledge` (type `query`), one Google knowledge base. Rename and rewrite the description per client. |
| `phone-number.json` | The Vapi-provider number settings. Reference only (not created by `install.mjs`). |

## Placeholders a client install fills
- `<CLIENT_MAKE_WEBHOOK_URL>`: where the end-of-call report is posted (client's own Make scenario or other receiver).
- `<CLIENT_CALENDAR_ID>`: the shared Google calendar id (appears in both calendar tool descriptions). Also change `timeZone America/New_York`, the 30-minute length and the summary format in those descriptions.
- `<CLIENT_KB_FILE_ID_1>`: id of the knowledge file uploaded to the client's Vapi (`POST /file`). Only needed when uploading by hand — with `businessInfoDir` in `client.json`, `install.mjs` uploads the files itself and fills this in (see below).
- `<TOOL_ID_*>` in `assistant.json`: filled automatically by `install.mjs` from the created tool ids.
- `<CLIENT_PHONE_NUMBER>`, `<ASSISTANT_ID>` in `phone-number.json`: manual.
- `<PRODUCT_1>`/`<PRODUCT_2>`/`<PRODUCT_3>` (system prompt) and `<PRODUCT_LIST>` (system prompt
  + knowledge tool description): the client's own products, one line each. `<FOUNDER_NAME>`
  (system prompt + knowledge tool description): who the assistant names as the founder.
- Not in the JSON, set in the client's Vapi dashboard first: the Google Calendar integration/authorisation for the calendar tools (the tool JSON carries no credential id; it is org-level in Vapi). The Google account connected MUST be a dedicated account that can see only the booking calendar (see "Calendar tools: pinning the calendar").

## Install order
1. Client Vapi account exists, Google Calendar connected in it using a dedicated Google account that only has the booking calendar (not a personal or staff account), knowledge file uploaded.
2. Write `client.json`: `{"CLIENT_MAKE_WEBHOOK_URL": "...", "CLIENT_CALENDAR_ID": "...", "CLIENT_KB_FILE_ID_1": "..."}` — or put `businessInfoDir` in it and let `install.mjs` upload the knowledge files for you (next section).
3. Dry run: `node install.mjs client.json` prints the 4 requests (3 tools, then the assistant). No network.
4. Live: `VAPI_PRIVATE_KEY=<client key> node install.mjs client.json --live`. Creates the tools first (`POST /tool` x3), then `POST /assistant` with the new tool ids, prints the assistant id. Tests: `node --test install.test.mjs` (stubbed fetch).
5. Number: in the client dashboard buy or import a number and attach the assistant (`POST /phone-number`, see `phone-number.json`). Not scripted.

## Business-info directory: one source, two products
Put `businessInfoDir` in `client.json`, pointing at the client's business-info directory — about, FAQ, hours, prices, policies, one `.md` file each. `install.mjs` uploads every file to Vapi (`POST /file`) and fills the knowledge tool's `fileIds` with the returned ids, so the hand-pasted `CLIENT_KB_FILE_ID_N` values are only the fallback for a client who uploaded by hand. That SAME directory is the one source both Vallarian products read: the ask-your-business chatbot ingests it via its `docsDir`, and this installer uploads it via `businessInfoDir`. One directory, two products, no second copy to drift. The shared sample is `kits/vallarian-demo/` in ask-your-business — the Vallarian demo business, canonical there, never forked per product. The shared rule — *"I'm not sure. Want me to pass this to the team?"* — is carried verbatim by the assistant's system prompt, and a pin test in `install.test.mjs` fails if a per-client rewrite drops it.

## Calendar tools: pinning the calendar (security)
Problem: in our export, `calendarId` and `timeZone` are only a sentence in the tool `description` ("Always use calendarId ..."). Vapi documents both as fields the model fills in, defaulting to the connected account's primary calendar (https://docs.vapi.ai/tools/google-calendar). A caller could talk the model into checking or booking another calendar on the same Google account. Vapi's tool API (https://docs.vapi.ai/api-reference/tools/create) shows no fixed or const calendarId/timeZone setting for `google.calendar.*` tools: only `function`, `messages` and `rejectionPlan` (and the live tool JSON has none). The dashboard doc screenshot mentions Calendar ID and Timezone fields on the tool editor; whether those are stored as fixed values is NOT confirmed from the API, so check by GET `/tool/<id>` after setting them there.
Fixes, strongest first:
1. Least privilege (do this always, client install step): connect Vapi to a DEDICATED Google account that can see only the booking calendar (create the client a calendar-only Google account, or share just the booking calendar to a fresh account). Then "primary" is the booking calendar and nothing else exists to reach. Never connect a personal or staff account that holds other calendars. The Vapi connection is account-wide OAuth (it asks for access to the whole Google Calendar), so the account boundary is the only hard limit.
2. Server-side wrapper (hard pin): replace the two Google tools with Vapi API Request tools to a Make webhook (https://docs.vapi.ai/tools/integrations/make) whose Google Calendar module has the calendar id fixed in the scenario; the model only sends start/end/attendee. The id never reaches the model.
3. Weaker, add on top: remove the calendar id from the descriptions once the dedicated account is used (model then defaults to primary); a `rejectionPlan` (Vapi regex/liquid conditions on the conversation) can block booking before the caller confirmed, but is not documented as inspecting tool arguments, so do not rely on it for this.

## Summary email: what Vapi shows (checked 2026-12-07)
The assistant sends `end-of-call-report` to the server URL. The call objects (last 6 calls; the assistant has only 6) carry no webhook result, status code or delivery field; `analysis` is `{}`; `summaryPlan.enabled` is false, so Vapi's own `summary` is empty. The per-call `artifact.logUrl` is a signed storage link that returned an authorization error. So delivery to Make is NOT observable from Vapi. Proving the email needs the Make execution history in the other org, or one real call with a look at the inbox.

## Text messages (SMS): feasibility = yes, with a Twilio number
Source: https://docs.vapi.ai/tools/send-text and https://docs.vapi.ai/tools/send-text/configure
- Vapi has a built-in Send Text tool (tool `type: sms`). The assistant sends one text per call to the tool, DURING the call, from a Twilio number imported into Vapi. US sender and recipient only; the number needs A2P 10DLC registration (or toll-free verification). Vapi-provider numbers (like our current test line), Telnyx, Vonage and SIP trunks cannot send. Not in chats, not on GPT-Live models.
- Caller confirmation: create a Send Text tool, From Phone Number = the imported Twilio number, "To Phone Number (Preset)" = `{{customer.number}}` (texts only the caller; fails on web calls, which have no caller number), optional preset body with variables, e.g. `Your call with <Business> is booked for {{appointmentDate}}.` Add a Request Complete and a Request Failed message. Prompt line: "After you book, ask if they would like a text with the details; if yes use `send_text_tool`."
- Business text summary: two options. (a) A second Send Text tool with the To preset to the business mobile; the prompt tells the assistant to call it before ending the call (the text is written by the model during the call, no transcript-based summary). (b) After the call: the end-of-call report webhook goes to Make, which calls the Twilio "Send an SMS" module with a summary. (b) works with any Vapi number but needs a Twilio account anyway, and `summaryPlan` turned on so there is a summary to send.
- Exact API field names for the sms tool are not shown on the docs pages I read (the dashboard fields are From Phone Number, To Phone Number (Preset), Message Body (Preset)). Create the tool once in the dashboard, GET `/tool/<id>`, and add it to this export; do not guess the JSON.
- Client provides: a Twilio account (or we buy a number in a Twilio account for them), 10DLC registration, the business mobile for summaries, wording of the confirmation. The Twilio credentials live in the operator's secret store (names only checked). Our current number is a Vapi number, so SMS needs importing a Twilio number first. Nothing was sent or changed.

## Outlook / Microsoft 365 calendar: feasibility
Native Vapi tool: no. Vapi's integrations list is Make, n8n, Google Calendar, Google Sheets, Slack, GoHighLevel (https://docs.vapi.ai/tools/integrations), and `llms.txt` has no Outlook or Microsoft entry. Two ways:
1. Make (recommended; we already use Make): a Vapi API Request tool (Vapi's recommended default for a plain JSON webhook, https://docs.vapi.ai/tools/integrations/make) or a Function tool posts to a Make webhook; the scenario uses the Microsoft 365 Calendar module (monitor, create, update, delete events: https://apps.make.com/microsoft-calendar). Needs two tools: availability (webhook returns free slots as JSON; the webhook response must be JSON) and booking. Slot logic (working hours, length, buffers) is built in the scenario.
2. Own server: a Function tool to a small service calling Microsoft Graph (calendarView / getSchedule and create event). More work, no Make fee.
Client provides: a Microsoft 365 account that authorises the Make connection (or an Entra app registration with Calendars.ReadWrite for option 2), the calendar to use, appointment length and hours. Personal Outlook.com vs work 365 differ in Make's connection setup: confirm on a test account. Not built or tested.

## Measured results

- Install suite: **3/3 green** (`node --test install.test.mjs`, stubbed fetch, no network —
  run 2026-12-08 on the QA box): the dry run makes zero requests and prints the plan; the
  live path creates the three tools then the assistant with the real tool ids filled in; a
  missing placeholder value throws before any request leaves.
- Provenance: exported 2026-12-07 from a live assistant by read-only GETs. Secrets, ids, the
  calendar id, the phone number and the webhook URL are placeholders; the product list and
  founder name are placeholders a client install fills (table above). No credential, id or
  number from any live account is in this export.
- The calendar-pinning analysis and the SMS/Outlook feasibility notes cite the vendor docs
  as they stood on 2026-12-07; re-check them before relying on either.

---

© Vallarian. All rights reserved.
