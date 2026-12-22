# Custom Helpdesk Forms – how the parts fit together

YouTrack app (vendor Codeo). A project admin designs a form in YouTrack. Every custom form has a dedicated YouTrack online
form behind it (the "carrier" in the code). People fill in the form without logging in, in two ways:

- on YouTrack's own page of that online form, the **direct link** `{base}/form/{uuid}`. The builder gives the page the
  title, texts and fields of the custom form (`online-form.js`). To show only the labels of the form there, it uses
  **label fields** (`label-fields.js`, see below);
- on the admin's own website, with an embed snippet or a standalone HTML page that the builder generates.

The ticket is created through the online form either way, and the app's on-change rule turns it into the designed ticket:
summary, description, custom fields and tags, after checking every value on the server.

`form-core.js` is the single source of truth for the form model, validation, summary/description composition, the
envelope and error tags. Read it first. Never duplicate its rules elsewhere: call it.

## Verified on YouTrack 2026.3 (YouTrack Cloud from 2026-12-17, a clean YouTrack Server 2026.3.22418 on 2026-12-22)

- `POST {base}/api/feedbackForms/{carrierUuid}/submit?fields=idReadable` with `multipart/form-data`, part
  `feedbackForm` = JSON `{email, summary, description, fields: [], articleViews: [], captchaToken?}`, parts `files`
  = attachments. JSON bodies get 415. Works without login (`credentials: 'omit'`), from any origin, and with
  `mode: 'no-cors'` from an opaque (`Origin: null`) sandboxed iframe; the ticket is created even when the response
  cannot be read. Success: `200 {"idReadable":"HELP-108"}`.
- With CORS allowed for the page's origin the page can read the response. Without it, `fetch` in `cors` mode throws
  `TypeError` **after the ticket was created** – never retry automatically on TypeError (duplicates).
- A `workflow.check(false, msg)` in the rule returns `400 {"error":"bad_request","error_description": msg}` to the
  submitter, and nothing is created. Missing summary: `400 invalid_properties`. Missing email: `400 "No reporter
  provided"`. Disabled carrier: `404` for GET and submit. Carrier with CAPTCHA on: `captchaToken` required
  (without a valid one `403 invalid_captcha`; reCAPTCHA v2 checkbox; public key in `GET /api/feedbackForms/{uuid}?fields=form(useCaptcha,captchaPublicKey)`);
  without keys configured, submit returns `500` with a text about reCAPTCHA.
- Even rejected submissions create a REPORTER account for the email (YouTrack behaviour; CAPTCHA limits abuse).
- In the rule: `issue.channel.name` and `issue.channel.extensionProperties` work; `channel.id/uuid` do not exist;
  `issue.attachments` is empty when the rule runs at creation (attachments cannot be required server-side);
  `ctx.currentUser` is the reporter account; `projectField.typeName` gives the type id (`enum[1]`, …);
  `findValueByName`, `issue.tag(tag)`, `Tag.findByExtensionProperties` work; date fields get epoch ms.
- `integer` fields hold 32 bits: a larger number is stored as another one, without an error (2147483648 becomes
  -2147483648). The page refuses it; the rule keeps it in the description.
- The SLA policies of a helpdesk project set or clear `First Reply`, `Next Reply` and `Resolution Time` (type `date and
  time`, names fixed in the generated workflow) on every new ticket, so they cannot be targets (`isSlaField`).
- A project field that must not be empty and has no default does not stop a ticket from an online form (`Assignee` of the
  test project stays empty), so the builder only gives a hint.
- YouTrack refuses to write a custom field that its condition hides. `projectField.isVisibleInIssue(issue)` depends only
  on that condition; REST gives it as `condition(showForNullValue,field(field(name)),values(name))`.
- YouTrack removes square brackets from `workflow.check` messages, so rule errors are written
  `HF:<code>:<key,key> <message>` (no brackets); `FormCore.parseError` reads both forms.
- Markdown: a backslash before `@` does **not** stop YouTrack from turning `@login` into a mention (it links and can
  notify the user). `FormCore.escapeMarkdown` puts a zero-width space after an `@` that could start a mention
  (verified: no link); email addresses stay as they are. Customer text must always go through `markdownValue`,
  `escapeMultiline` (both write web addresses as `<…>`) or `escapeMarkdown`,
  including the readable part the runtime sends before the envelope.
- Project extension property of 4 MB is stored and read back fine.
- YouTrack serves app files without login (`/api/appResources/{appId}/...`), normally with a CSP `sandbox`, but a `304`
  answer comes with another policy, so a page from the browser's cache runs unsandboxed. Do not build public pages on it.
- `TextFeedbackBlock.text` of an online form is Markdown without HTML. App widgets cannot be embedded there.
- YouTrack's page names its boxes itself: "Email address", "Summary", "Description", and for a custom field its localized
  name or name. The box for files has no name. Nothing in a block changes that; `description` of a block is a hint next to the name.
- "Email address" and "Send" are in the language of the person's YouTrack profile. People who are not signed in have the one of
  the user "guest", whose language cannot be chosen in the list of users. The language of the form has no influence, and neither
  has the browser or a parameter of the address; `/form-without-authorization?id=` has the system language, too. Only
  YouTrack's own embedding code takes `data-lang`.
- On `/form/{uuid}` YouTrack makes a signed-in person the reporter and leaves out the box "Email address" (agents of the project
  get "Reporter or email address" instead). The API sends the same blocks to everybody; the page decides, in its own code
  (YouTrack 2026.3, read in the running page): its store sets `authorizedPosting = !currentUser.isGuest` and the form component
  gets `withEmail: false`, which drops every block of the type "email" and sends with the sign-in. No setting of the online form
  or of a block changes that (its settings: title, confirmation text, blocks, colours, theme, allowed origins, inline, default,
  CAPTCHA, disabled). A string field box is shown to everybody, so a second box for the address would show to visitors twice,
  and without the "Email address" block YouTrack refuses visitors ("No reporter provided"). A text block above the box stays, so
  the label of the form that stands there (`emailLabelPlace` 'above') carries `pageSignedIn`. People who are not signed in are
  sent by YouTrack itself to its page without sign-in, which shows the box; the address bar shows `/form/{uuid}`. The app gives
  only `/form/{uuid}`.
- `POST .../feedbackForms/{formId}` with `{title, confirmationText, blocks: [...]}` replaces all blocks; blocks with an
  `id` are kept, and an unknown `id` is dropped without an error. A `CustomFieldFeedbackBlock` needs
  `projectField: {id, $type}`. User fields are refused.
- The Summary and Description blocks are not needed: a request without them is accepted, with or without a summary.
- YouTrack's own editor (`/admin/project/{key}/form/{formId}`, "Edit form" in Online Forms) sends a `POST` for the form as soon as
  it opens and puts a Description and a Summary block at the top when they are missing (measured). Nothing in the form prevents
  that. `addedBoxes` in online-form.js finds them, the builder offers to remove them, and the rule keeps what people write there
  ("Summary" becomes a line of the description when the form has a summary of its own).
- With a block for a project field that must not be empty and has no default, YouTrack refuses every request that leaves
  the field empty, also one from a website (`400 {"error": "Field required"}`); see `boxProblem`.
- A conditional field shows on the page only when the field of its condition is there, too, and has the right value. So a question
  for it gets a box only together with the box of the other field (`boxProblem`: `condition`).
- YouTrack's own number box reads "1.500" as 1.5 and stores whole numbers outside 32 bits as other numbers, and its date box can
  save the day before or after. The rule sees only the result. A link with only the labels of the form avoids these boxes; for
  the others the builder warns (`numberBoxes`, `dateBoxes`).
- The page shows the text of `workflow.check` as it is, sends custom fields as `fields`, takes the reporter from the login
  when there is one (it then hides the email box), and preselects the default values of the project.
- `submit` also stores `fields` entries for project fields that are not on the online form, so a request made by hand can
  fill any of them. The rule must not trust a field because the page does not have it.
- A private field (`isPublic: false`) and a field with `visibleToGroups` still have their boxes on the page, for visitors
  and for signed-in users outside the group. Their values arrive, the rule reads and empties them, and the ticket does
  not show a `visibleToGroups` field to anyone else, also not in its history (`POST admin/projects/{id}/customFields/{id}`
  with `{$type, visibleToGroups: [{id}]}`; undocumented).
- Custom fields: the name (any case) must be unique together with the type in the whole YouTrack
  (`400 {"error": "must-be-unique"}`), and may not contain ":". `localizedName` takes anything, also twice. YouTrack
  shows it wherever it is set. `emptyFieldText` may not be null or blank; U+2800 is accepted and looks empty.
- `POST admin/customFieldSettings/bundles/enum/{id}` with `values` replaces the set: values left out are removed, `ordinal`
  gives the order, new values are added. A value that is there already keeps its name and its `archived` state in that request
  (measured 2026-12-21 on a list made for the test); `POST .../bundles/enum/{id}/values/{valueId}` with `{name, archived}`
  changes them (`keepValues` in api.js does both).
- Extension properties work on `ProjectCustomField`, in HTTP handlers and in the rule.
- The page's date box sends the chosen day with the time that it is for the visitor, as epoch ms, and a `date` field keeps the
  day that this is in UTC (measured: 24 December, chosen in Los Angeles at 17:29, is stored as the 25th; chosen in Istanbul at
  00:59 or in Tokyo at 03:28, as the 23rd). Nothing in the request says where the visitor is, so the rule cannot repair it: label
  fields ask for dates as text (`LABEL_TYPES`, `readDate`), and a date never uses the box of a project field (`ownBox`).
- Making the label fields of a form asks about `groups` (once), and for each field about `admin/customFieldSettings/customFields`
  and `admin/projects`; the set of values of a list was made without a question (measured with three forms).
- HTTP handlers: the platform enforces an endpoint's `permissions` (403 for guest). Endpoints without `permissions`
  are callable by the guest account where guest is not banned – every endpoint here declares `UPDATE_PROJECT`.
- `HELPDESK_CHANNEL` widget = a card in Project settings > Channels, next to Email and Online Forms; it opens the
  widget in the settings page. `host.fetchYouTrack` there runs as the admin (admin REST works, no extra approval for
  GET; mutating requests may show a confirmation prompt unless approved via `youTrackApiAllowedEndpoints`).
- Admin REST used by the builder (undocumented but used by YouTrack's own UI):
  `GET  admin/projects/{projectId}/plugins/helpDeskSettings/feedbackForms?fields=id,uuid,title,disabled,useCaptcha,allowedOrigins,blocks(id,$type,ordinal,required,projectField(id,field(name)))&$top=-1`
  `POST admin/projects/{projectId}/plugins/helpDeskSettings/feedbackForms?fields=id,uuid,title` body `{title}` → empty form;
  with reCAPTCHA keys in YouTrack it has CAPTCHA on unless the body says `useCaptcha: false` (measured 2026-12-22)
  `POST .../feedbackForms/{formId}/blocks?fields=id,$type` body `{$type, ordinal}` for `EmailFeedbackBlock`,
  `SummaryFeedbackBlock`, `DescriptionFeedbackBlock`, `AttachmentsFeedbackBlock`
  `POST .../feedbackForms/{formId}?fields=id,disabled,useCaptcha,allowedOrigins` body `{disabled}` / `{useCaptcha}` /
  `{allowedOrigins: 'a.example.com,b.example.com:81'}`: one text, or null; a list is refused (`type mismatch`). Commas, semicolons and
  line breaks separate websites, a space does not; an entry is compared letter by letter with the host of the page, `http(s)://`
  before it and then a path after it are fine; capitals, `www.example.com/`, `:443`, `:80` and wildcards match nothing; other ports count; the CORS settings of the Global Settings do not
  change (measured 2026-12-22 on YouTrack Server 2026.3.22418)
  Documented REST: `admin/projects/{id}/customFields?fields=id,canBeEmpty,field(id,name,fieldType(id)),bundle(values(name,archived))`,
  `tags?fields=id,name,owner(login,name),visibleFor(name),readSharingSettings(permittedGroups(name),permittedUsers(login))&$top=-1`,
  `users/me?fields=email`, `DELETE issues/{id}`.

## Extension properties (entity-extensions.json)

| Entity | Property | Content |
| --- | --- | --- |
| Project | `hfStore` | JSON of the store (`FormCore.normalizeStore`) |
| FeedbackForm | `hfCarrier` | the carrier stamp (`form.carrier.stamp`, random 24 chars) |
| ProjectCustomField | `hfLabel` | the stamp of a label field (`Page.fields[key].stamp`, random 24 chars) |
| Tag | `hfTag` | the tag stamp (random 24 chars) |

Store (`hfStore`) = `{ v, rev, forms: { [formKey]: Form }, pending: { [formKey]: { nonce, expires } }, last }`, with
`Form.carrier = { uuid, formId, title, stamp, bound, boundAt, setupIssue, page, other }` (all normalized by form-core).
`page = { rev, boxes: [field key], more, fields: { [field key]: { id, name, stamp } }, own: { [field key]: name } }` or null:
what YouTrack's page shows now. `fields` are the label fields, `own` names the custom field whose box a field has instead
("Saved to" may be another one by now: the answer is saved there, and the former field keeps its copy, because the rule cannot
see whether the project requires a value in it). Requests from that page are checked against version `rev`, so a page that
could not be updated keeps working. When the project no longer has a field with the name in `own`, it was renamed, and the rule
takes the present "Saved to" (`boxField`).
`other` is the page that an update is about to show, and afterwards the one before it: the rule takes the one whose boxes
hold the answers (`usedPage`), and tries a later `other` (`isLater`) before it refuses a request. So a request gets through at
every moment of an update and from pages that were opened earlier, unless the new version requires an answer that the earlier
page did not ask for: then the message says to reload the page. `last` has the last version of every deleted form: a form with
the same key, new or from a backup, goes on counting, so that old website code does not fit by accident.
`past` has the label fields of pages before `other`, each with the time until which people may still have such a page open:
`usedFields` counts them, so that nobody renames them. `claims` of the store has the label fields that an update is about to rename (an
hour, or until a page has them). `claimedElsewhere` keeps them from all other updates, also from those of the same form in another
window: a window knows its own claims by their time.
The page before the last update counts for a day (`until`); `next` marks one that an update is about to show. Label fields and
custom fields decide first which of the two a request came from, because YouTrack's own editor can add the boxes "Summary" and
"Description" to any page. Texts are never cut: what is too long is refused with a message.

## Label fields

YouTrack writes the name of a project field next to its box, and the names "Summary" and "Description" cannot be changed.
For a form with `labels: true`, every field except the email address therefore gets a label field: a custom field of the
project whose `localizedName` is the label (with "*" when required). `FormCore.labelField` says what it must look like,
`labelPlan` compares that with the project. A field that is saved to a project field which already looks the same keeps the
box of that one (`ownBox`).

- They only carry answers. The rule reads them by their stamp (`takeAnswers`), checks the answers like any other, saves them
  where the form says, and empties **all** label fields of the project on every request. Answers that the version does not
  ask for go to the description. A website request with a label field was made by hand and is refused. The default value
  that a project may have for a label field is in every new ticket, so it counts only on a page that shows the field.
- They are optional, private and visible only to a group without members ("HELP form labels (keep empty)"), so nobody sees
  them in tickets.
- Names: "Full name (HELP form label)", "… 2" when that is taken (`LABEL_NAME_RE`). The backend gives a stamp only to fields
  with such a name.
- A label field on a page keeps its question: people may have the page open, for a day after it was replaced (`past`). Only "*", the
  choices and the placeholder change in place; for other words the app takes a label field that no page uses, or makes one. Forms with the same question
  share a field, and a field that another project uses is never changed.
- Fields are never deleted. They are empty, so an admin can remove them in Project settings > Custom Fields.
- Tickets from an online form without a stamp (a copy made in YouTrack) keep their answers: `keepAnswers` writes them into
  the description. Without the app they stay in the hidden fields, so the builder says to change back before removing it.
- Measured live: a form that the builder published with two existing label fields asked for approval four times (two names,
  the online form, its fields), its page showed "Email address" and the two labels, and the ticket and its history had only
  the fields where the answers belong.
- A label field takes two requests, so two approvals, and they cannot be one (measured): `POST admin/projects/{id}/customFields`
  takes only a custom field that exists, and `POST admin/customFieldSettings/customFields` ignores `instances`.
- `POST groups` is not declared in the manifest on purpose: an approval would also cover changes to other groups.

## The fields of each form on its tickets (form-field.js)

`store.formField = { on, name, values: { [form key]: name } }`. Turned on by a project admin below the list: the builder adds a public
list field ("Form", or "Helpdesk form" when that name is taken) whose values are the titles of the forms (a title that two forms have
gets the key), records it with `POST form-field` (the backend accepts only an `enum[1]` field of the project), and gives every project
field that a form fills, in its present version or in its history, a condition of YouTrack: `FieldBasedCondition` on the list field with
the values of those forms and `showForNullValue: true`, so that tickets from email keep all fields. Sent as YouTrack's own settings send
it (`POST admin/projects/{id}/customFields/{id}` with `{ $type, id, condition }`; `condition: null` removes it). Not changed: required
fields (YouTrack would refuse tickets without them), fields with a condition of their own (one per field), label fields, SLA fields and
fields that no form fills. Saving, publishing, deleting and importing keep it up to date (`keepFormField`): a renamed form renames its
value, so that its tickets follow, and the value of a deleted form is archived; the list calls the setup not up to date while
an active value has no form (`formFieldCurrent`), so that "Update the fields" repairs what versions before 1.6.9 left. The rule writes the value first (`formMark`), before the
answers, which the conditions may hide otherwise. Measured live (2026-12-21): the setup, the condition with `showForNullValue`, a ticket
of a form that fills the field (shown) and one of a form that does not (hidden). Not measured: whether YouTrack's page shows the own box
of such a field while the list field is not on the page; `boxProblem` assumes it, because the empty value meets the condition.
The editor says nothing about such a condition when tickets of the form show the field; when the form fills a field that the
condition does not show for it yet, it says that saving adds the form (`formFieldShows`). Other conditions keep their warnings.
YouTrack gives a request its number before the rule sees it, so a refused request uses up a number. `required` of a block of an online
form is read-only: it follows `canBeEmpty` of the project field (measured 2026-12-21).

## Languages

`def.locale` is `en`, `de`, `tr` or `auto` (`FormCore.AUTO`, the choice of a new form): the texts of the app follow the person.

- Nothing shows or stores a text of an `auto` form before `FormCore.inLanguage(def, lang)` gave it a language.
- **Website:** `form-runtime.js` takes the first language of the browser that has texts, and sends it as `l` in the envelope, so
  that the rule answers in it.
- **Direct link:** hints and the message after sending are part of the online form and the same for everybody. They have the
  language of this YouTrack (`siteLanguage` in model.js, from `admin/globalSettings/localeSettings` or `config`). The page record
  keeps it as `lang`, so the link is updated when the language of YouTrack changes. Messages of the rule have it, too. They do
  not follow the profile (`User.language`): YouTrack takes the account from the email address that somebody types.
- **Tickets** have the language of YouTrack (`page.lang`), because agents read them.
- Nobody knows in which language a person types a number or a date on the direct link of an `auto` form. So `parseNumber` and
  `readDate` take only what means the same in every language: "1.500" is refused, "1500" and "12,5" are not.
- The label of the email field stands above YouTrack's box when the form has another language than YouTrack
  (`emailLabelPlace`).

## Backend endpoints (backend.js, scope `project`, all `permissions: ['UPDATE_PROJECT']`)

Call from the widget with `host.fetchApp('backend/<path>', { scope: true, method, body, query })`.
When "Saved to" of a field changes to another custom field or tag, the older versions with the same key and target follow
(`retargetHistory`) when the label is the same or the target was only renamed, so that pages with older code write to the
repaired target. All questions of a version move together, so two of them can trade places; none moves into a field that another
question of that version keeps. Errors with `soft: true` come from rules that older forms may break: they stop a changed form, but not
an import. Imported targets get the field id `0-0` (ids differ between YouTrack sites) until the form is saved again.
Every write takes `rev` (the store revision the widget last saw) and answers `409 { error: 'conflict', store }`
when it is stale. Every answer that changes the store returns `{ store }` (normalized, with `rev`).

| Method | Path | Body / query | Does |
| --- | --- | --- | --- |
| GET | `store` | – | `{ store, now, project: { key, name }, fields, tagOwners }`. `fields`: the names of all custom fields of the project; the REST API leaves out the private ones for an admin who may not see them, and the builder must not call them gone. `tagOwners`: `{ [tag code]: login }` for the tags that the forms name, because two people can have tags with the same name. |
| POST | `form/save` | `{ rev, key?, def, origins?, pageUrl? }` → `{ store, key }` | `pageUrl` is the address of the admin's own page: `cleanPageUrl` (http/https) or `''` to remove it; left out, the stored one stays. Not part of backups. Validates with `normalizeDefinition`; errors → `400 { error: 'invalid', errors }`. A changed definition is also refused when the project cannot store it (`projectProblems`: field gone, type that the input cannot fill, list values the field does not have); tags that are gone and archived values are only returned as `warnings`. New form when `key` is empty (key derived from title, unique). When what the page shows (`publicDefinition`) differs, `form.rev++` and the previous def goes to `history` (max `LIMITS.history`; the version that YouTrack's page shows is never dropped); other changes apply to the current version. An unchanged `def` (domains, page address) is always accepted. |
| POST | `form/status` | `{ rev, key, status: 'live'\|'paused' }` | Pauses or resumes. |
| POST | `form/delete` | `{ rev, key }` | Removes the form and its pending bind. The carrier keeps its stamp, so that it refuses what still arrives through it. |
| POST | `form/labels` | `{ rev, key, labels }` | Whether the direct link shows only the labels of the form. |
| POST | `form/claim` | `{ rev, key, ids }` | Reserves label fields (`claims` of the store) before YouTrack is asked to rename them: that request may wait for the admin's answer for minutes, and no other update may take the fields meanwhile. |
| POST | `form/retire-history` | `{ rev, key }` | Empties `history`, so only the current version is accepted. Refused while YouTrack's page shows another version. |
| POST | `carrier/prepare` | `{ rev, key, uuid, formId, title }` | Records the carrier (bound: false), keeps or creates `stamp`, creates `pending[key] = { nonce, expires: now + 15 min }`. Returns `{ store, nonce }`. |
| GET | `carrier/status` | `?key=` | `{ bound, boundAt, setupIssue }` |
| POST | `carrier/page` | `{ rev, key, uuid, page, next? }` | Records what YouTrack's page shows and stamps its label fields. `next: true`: the widget is about to change the page (stored as `other`). Refused when `page.rev` or a key in `boxes` is unknown, a field has no label field name, or `uuid` is not the connected online form. |
| POST | `carrier/forget-setup` | `{ rev, key }` | Clears `setupIssue` after the widget deleted that ticket. |
| POST | `tag/stamp` | `{ name, ownerLogin }` | Finds the tag by name (and owner), stamps it (keeps an existing stamp). Returns `{ key, name }`. |
| POST | `import` | `{ rev, keepHistory?, forms: { [key]: { def, rev?, history?, status, origins } } }` | Restores definitions from an export (carriers must be connected again). Older versions (`history`) are stored only when `keepHistory === true` and only for new keys; each entry must pass `normalizeDefinition`, have an integer `rev` in 1..`rev`-1 and not repeat a `rev`, or it is dropped. `rev` counts up to 1,000,000: near the end of the range every later version would get the same number. `dropped: [{ title, revs }]`: versions of replaced forms that did not fit any more. |

## Intake rule (intake.js)

Guard: `issue.becomesReported` and (the channel has an `hfCarrier` stamp, the description contains the envelope fence, or a
label field has a value). Action:

1. Channel without stamp, envelope with `bind`: when `store.pending[f].nonce === bind` and not expired, stamp the
   channel with `store.forms[f].carrier.stamp`, set `carrier.bound = true`, `boundAt`, `setupIssue = issue.id`,
   delete `pending[f]`, write the store, set summary "Custom Helpdesk Forms: online form connected (you can delete this
   ticket)". Never reject. Any other unstamped ticket: only `keepAnswers`.
2. Stamped channel: find the form whose `carrier.stamp` matches → else reject `unknown`. Envelope missing → a request from
   YouTrack's page, see 4; unreadable or `f` ≠ form key → `bad`; paused → `paused`; revision not current or in history →
   `old`; honeypot filled → `spam`; `t < LIMITS.minFillMs` → `tooFast`; `validateSubmission(def, d, {strictKeys, canonical})`
   errors → `required` (any required-type error) or `invalid`, with the field keys. Only what the customer sent is a
   reason to refuse; a project that changed never is.
3. Apply: summary (`composeSummary`), custom fields, tags, presets, description (`composeDescription`, plus a line for
   every value that its target did not take). `writeFields` writes customer values and fixed values in up to four
   passes, because a field can depend on another one (condition, filtered values); the live type of the field decides
   how a value is written (`inputWrites`, `presetFits`). What goes into the description instead: the field is gone,
   hidden or of a type that does not take the value; a list value that no longer exists (the others are written); a value that a
   later write ruled out, also one that YouTrack had put into its own box; a
   number outside 32 bits for `integer`; a number whose digits the field does not show (also leading zeros); the time of a
   date that went into a `date` field; a value for an SLA field; a typed email address that differs from
   `issue.reporter.email`. Fixed values that fail are only logged, because customers
   can read the description. Fields are found by name, never by id, and the builder matches them the same way
   (`findTargetField` in model.js). `displayValue`: Turkish and German forms show numbers with a decimal comma and dates as
   20.12.2026; English forms show the stored form.
   Error texts: `FormCore.formatError(code, keys, FormCore.t(def.locale, 'srv…'))`.
4. YouTrack's page (`intakePage`): without `carrier.page` → `unavailable`; a stamp that no form has → `srvGone` in both
   languages (the form was deleted or has another link now). The values come from the label fields (read as
   people type them: "1.500,5" in Turkish and German), the summary, the description and the custom fields that YouTrack already
   filled (`readBox`), and pass `validateSubmission` like the others; the Summary box is plain text, so numbers, dates and choices
   in it are read as people type them. Not
   checked: the email address (YouTrack took the reporter from it), a field that its condition hides, the project's default
   value of a list, which nobody chose, and a list whose values in the project are no longer those of the form. A choice that
   the list of a label field has and the form does not, and the answer of a label field whose type was changed, go into the
   description. Fields without a box (`rest`) were
   asked for above the description box: their answers stay in the description, and the box must not be empty when one of
   them is required. Refusals are plain text without the `HF:` tag.

## Form runtime (widgets/builder/form-runtime.js)

`function hfRunForm(Core, config, mount)` – self-contained (uses only its arguments and browser globals). The builder
inlines `(${FormCore.factory})()` and `${hfRunForm}` into the generated snippet/page, so neither may reference
anything outside itself. `config`:

```
{ v: 1, base: 'https://example.youtrack.cloud', carrier: '<uuid>', form: '<formKey>', rev: 3,
  def: FormCore.publicDefinition(def), captchaSiteKey: '' | '<key>', cors: true | false, preview: false }
```

Behaviour: renders into a Shadow DOM under `mount`; the Send button has `aria-disabled` while `validateSubmission`, the files or an
unticked CAPTCHA box say that it cannot be sent, and a click on it then marks the fields; labels, help, required `*` plus legend
(`requiredLegend`); errors shown on blur and on submit, error summary with links at the top, focus to the summary;
Send works through `click` and `submit` (a sandboxed frame without `allow-forms` gets no `submit`); it is never disabled (shows `sending` while busy and ignores double clicks); honeypot input hidden from
people, screen readers and password managers (random name `hf-` + 8 characters, label `leaveEmpty`, clipped in place so
right-to-left pages get no extra scrolling); `t` = ms since render; the send waits until `LIMITS.minFillMs` + 250 ms after
render and the request (files included) is taken at the click; number and integer inputs have no `inputmode`; the email input is `type="text"`, because Chrome and Edge convert the domain in an
`<input type="email">` ("gmaıl.com" becomes "xn--gmal-nza.com") before a script can see the typing mistake.
sessionStorage draft per form key and rev. When the form was updated meanwhile, the new version takes over the draft that an earlier
one left on a page that showed it (`-at`, path and query), without ticks; another page may have the code of the earlier version, and
keeps its draft. Both are cleared after success.
Attachments when enabled: max files, 10 MB each, checked before sending. Files chosen one after the other add up and can be removed
one by one. They are read before the request: one that changed after it was chosen is named (`fileChanged`), because in a request it
looks like a broken connection. reCAPTCHA v2 when `captchaSiteKey`; when Google's script does not load, the form says so and tries
again with the next Send.
The form shares its page with strangers: a light DOM child keeps rules like `div:empty` from hiding it, key events stay inside
(except Escape and Tab; not in the preview of the builder), because shortcuts of the page cannot see that somebody types in a shadow root, and the snippet looks for
the shadow root, not for an attribute, because tools like Turbo put back a copy of the page without it.
Submit: builds `values` via `Core.validateSubmission`, `summary` via `composeSummary`, `description` =
`composeDescription(def, values, null)` + `\n\n` + `encodeEnvelope({v:1,f,r,d:values,t,h})`, email from the email
field. `cors: true` → `mode: 'cors'`, read the answer: 200 → success (show `successId` when `idReadable`); 400 with
`parseError` → mark fields from `keys`, show message; 400 `No reporter provided` → the email field; other 400 → `server`; 403 `invalid_captcha`
(no token, or an old one) → `captcha`, from the second in a row on `server` (the keys in YouTrack no longer fit the code), or `unavailable` when the code has no box; 403 mentioning attachments → `filesRefused` (the file input is emptied and marked); 404 →
`unavailable`; 500 mentioning
reCAPTCHA → `captchaSetup`; TypeError → `unconfirmed` (do not retry). `cors: false` → `mode: 'no-cors'`, opaque
answer → `sentUnconfirmed` in a neutral box (class `hf-unconfirmed`), without id and without the form's own
`successMessage`: the answer may also be a rejection. `preview: true` → never sends; shows what would be sent.
All text through `Core.t(def.locale, ...)`; all DOM text via `textContent` (never innerHTML with data).

A text that is longer than its maximum is an error, never cut (no `maxlength` attribute).

## Builder widget (widgets/builder/, HELPDESK_CHANNEL, permissions UPDATE_PROJECT)

Plain HTML/CSS/JS ES modules, no build step, no CDN, Ring UI look via bundled `ring-variables.css`, follows the
YouTrack theme (body class `ring-ui-theme-dark` / computed background), system font. English UI text (shipped product).
All user text via `textContent`.

- `view-list.js`: the forms with their state and direct link, backup export and import.
- `view-editor.js`, `editor-fields.js`, `editor-presets.js`: settings, one row per field (Edit opens it in place; drag, arrows,
  remove with Undo), everything that can be added at the left of the rows (below them in a very narrow frame), fixed values
  and tags, live preview using the runtime with `preview: true`, Save with the error summary from `normalizeDefinition` and
  `projectErrors`, which compares the form with the project's present fields. Saving also updates the direct link.
- `view-publish.js`, `publish-carrier.js`: the direct link. One button adds the label fields, creates the online form, connects
  it with a setup ticket (no-cors submit, then polling `carrier/status`) and fills it. What keeps the link from working
  is said next to it with the button that repairs it. Optional: the form on the admin's website (domains →
  `allowedOrigins`, embed code, standalone page), CAPTCHA, another online form, only the latest version.
- `online-form.js` fills YouTrack's page: one box for the email address, the summary, the description and every custom field
  that can have one (`FormCore.pagePlan`, `boxProblem`), or the boxes of the label fields. Without label fields the labels
  stand above the boxes as texts, and fields without a box are listed above the description box. The title, texts, fields
  and the message after sending of the online form belong to the app: changes made in Online Forms are replaced (suggested
  articles and the customer group stay).
- `label-fields.js`, `label-dialog.js`: the label fields, and what the admin reads and chooses about them.

Several admins and several tabs: the store is read again at every change of the view and before a link is updated
(`updateEntry`, `makeLabelFields`), so a tab that stayed open never puts an older version online. Writes to the store go
one after the other (`write` in `api.js`), and so do updates of links (`inTurn` in `label-fields.js`). After YouTrack took a page, the
update looks at the store again. When the form changed while a request waited for an approval, it records the page that customers see
now and starts over (`outdated` in online-form.js). A field that another form has claimed is never put on a page. `updatesRunning`
says whether a link may only look outdated. After a `409` a write is made again for the newest store (`send` in `api.js`);
only the editor asks first, when the form itself is not the one that it was opened with. After a save the editor keeps its
draft, so nothing that was typed meanwhile is lost. Leaving the editor inside the builder asks: save, leave without saving, or keep
editing. YouTrack removes the frame without a question when the admin opens another page, and the sandbox allows no beforeunload
prompt, so the editor keeps its draft in `host.storage` (YouTrack 2026.2: per app, in the browser, 1 MB; `drafts.js`) while it differs
from what is stored, and the editor and the list offer it again. A reload of the page opens the view that was open (`place.js`):
YouTrack tells a widget of the project settings neither its address nor a reload (`host.navigation` is only for full-page
widgets), so an open view notes itself in `host.storage` every 2 s while it is visible; a new page opens a note younger than 30 s
that nobody renews any more, and starts at the list while another page of the builder is open. Only one change of the view runs at a time, and the open view is asked last
(`canLeave`), after the store came. What turns something off or deletes it compares what the admin saw with the newest store first:
a setup (`pub.seen`), deleting a form, the websites of an online form. An online form that was made but not connected is kept for the
next visit (`app.cache.created`), and the app turns it off when the admin starts again with a new one, unless another form uses it by
now. An answer with an older store than the present one is ignored (`loadStore`).

YouTrack asks the admin to approve the widget's changes at the top of the frame, in place of the app. `showQuestion` and, for
several requests in a row, `holdQuestions` in `ui.js` bring that into view; `scrollTo` explains how a frame scrolls the
YouTrack page.

## Security

Reviewed for 1.6.0 and three times for 1.6.3 (the rule, the backend, the form for websites, the builder); what was found has tests.

- **A script error must not let a request through.** YouTrack creates the ticket as it was sent when a rule ends with an error
  (measured: an object in the place of a number in the envelope was enough). So `guarded` in `intake.js` refuses the request when
  anything goes wrong, the envelope takes only values of the right type, and no text can keep the rule busy for long.
- **Requests made by hand** can fill every project field, as with any online form of YouTrack. The rule escapes "text" fields that
  the form does not have (`calmTexts`), because agents see them as Markdown, and empties a field that should have a fixed value but
  did not take it. Other fields keep their value: a workflow rule of the project may have set it.
- **Texts of strangers** are escaped in the ticket: no HTML, images, disguised links or mentions. YouTrack takes `.@login` and
  `_@login` for mentions, too.
- **Nothing tells a stranger who has an account:** messages never depend on the account of the email address.
- **Backup files** are untrusted: a form that is there keeps its status and its websites, the dialog lists every answer that would
  go elsewhere (by the question that people read, not by the key in the file) and every fixed value and tag that comes or goes, and
  the code of a tag counts only for a tag with that name that the admin may add (`foreignTags`).
- **Websites:** controls never have the name of a property of their form, and drafts belong to one online form.

## Tests

Tests: `dev/core-test.html` (shared rules), `dev/server-test.html` (intake.js and backend.js with stand-ins for the
scripting API), `dev/runtime-harness` (the form that people fill in), `dev/ui-test.py` (the builder on a simulated YouTrack,
`dev/fake-host.js`, with real mouse and keyboard events), `dev/world-test.py` (several windows, slow or lost answers and open pages, with
the real backend.js and intake.js; `dev/world/scenarios.js`), `dev/website-test.py` (the generated code on websites that hide, copy or
watch it, with real keys and files).
