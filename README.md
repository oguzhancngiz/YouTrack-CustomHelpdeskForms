# Custom Helpdesk Forms

Helpdesk forms with your own labels for [YouTrack](https://www.jetbrains.com/youtrack/). Decide what a form asks, which answers are required, and where each answer is saved in the ticket. People fill in the form through a link or on your website, without a YouTrack account.

![All features in 18 steps: labels, where answers are saved, project fields, required answers, undo, language, fixed values, publishing, the forms in Online Forms, only the fields of each form on its tickets, filling in, the ticket, your own website, the Send button, unsaved changes, CAPTCHA and backup](docs/marketplace/screenshots/demo.gif)

An online form in YouTrack shows YouTrack's names: "Summary", "Description" and the names of your project fields. With this app you type the labels yourself. Ask for "Full name" and save it as the ticket summary. Ask "How urgent is it?" and save the answer to Priority.

## Features

- **Your own labels.** Every field has the label you type, with an optional help text and placeholder. 13 field types: single-line and multi-line text, email address, phone number, web address, number, whole number, date, date and time, dropdown list, radio buttons, checkboxes for several choices and a single checkbox. File upload can be added to every form.
- **Saved where you choose.** The ticket summary, the ticket description, a custom field of the project (string, text, integer, float, date, date and time, enum, owned field, version or build), a tag that a checkbox adds, or a line in the description. The editor offers only combinations that can be stored, and it says so when the form no longer fits the project.
- **Required answers.** The form marks them, and the app checks every request again in YouTrack. A request without a required answer is refused with a message that names the missing fields, and no ticket is created. On your website, Send looks inactive until the required answers are there, and each field says what is missing.
- **A direct link.** Each form has a page on your YouTrack address. The link stays the same when you change the form. You choose whether the page shows only your labels, or your labels above YouTrack's names.
- **Your own website.** Copy the code into one of your pages, or download a complete web page. The code contains the whole form and needs no files from other servers.
- **Values every ticket gets.** Fixed values for project fields, and tags. Customers do not see them.
- **Only the fields of each form on its tickets.** One click below the list of forms adds a list field "Form" with the titles of the forms. Every ticket gets the title of its form there, and the project fields that a form fills are shown only on its tickets (and on tickets without a form, such as those from email).
- **Languages.** The texts that a form adds itself, such as error messages, have the language of YouTrack on the link and of the browser on your website. Or choose English, German or Turkish for a form.
- **An editor with a preview.** Drag fields to move them, undo a removal, see every change at once. Problems are listed with the buttons that solve them. Leaving with unsaved changes asks first, and changes are kept in the browser when the page closes.
- **Protection against spam.** A hidden field and a minimum time on your website, and CAPTCHA (Google reCAPTCHA, through YouTrack) for the link and the website.
- **Pause, backup, earlier versions.** Website code of the last 30 versions keeps working until you accept only the latest one or turn on CAPTCHA.
- **YouTrack look.** Ring UI colors, light and dark theme, usable with the keyboard.

| The editor in the project settings | The direct link, as people see it |
| --- | --- |
| ![Fields to add at the left, the fields of the form with an Edit button each, and the preview at the right](docs/marketplace/screenshots/screenshot-2-saved-to.png) | ![YouTrack's page of the form with the labels Email address, Full name, What do you need help with?, How urgent is it?, Phone number and Message](docs/marketplace/screenshots/screenshot-4-direct-link.png) |

## How it works

![A form leads to a ticket: the page or your website sends the answers to YouTrack, the app checks them and saves each one where the form says](docs/how-it-works.svg)

Every published form has a YouTrack online form behind it, which you also see under **Online Forms** in the project. The builder fills the page of that online form with the title, texts and fields of your form. When somebody sends it, a rule of the app checks the answers against the form that is stored in your project and turns them into the ticket you designed, or refuses the request with a message.

YouTrack writes the name of a custom field next to its box and does not let anyone change the names "Summary" and "Description". To show **only your labels** on the direct link, the app adds one custom field for each label. These fields carry the answers to the place you chose. The app then empties them, and neither agents nor customers see them on tickets. [CONTRACT.md](CONTRACT.md) describes this and everything else in detail.

## Requirements

- YouTrack 2026.3 or later, tested on YouTrack Cloud and YouTrack Server.
- A helpdesk project. Building forms needs the **Update Project** permission. To publish a form that shows only your labels you also need **Read Issue Private Fields**.

## Installation

1. Build `custom-helpdesk-forms.zip` (see [Development](#development)).
2. In YouTrack, go to **Administration → Apps → Add app** and upload the ZIP file.
3. Attach the app to your helpdesk projects: open the app in **Administration → Apps**, then **Projects → Manage projects**.
4. Open **Project settings → Channels → Custom forms** in one of these projects.

Uploading a newer ZIP replaces the installed version and keeps the forms. [Getting started](docs/marketplace/getting-started.md) leads through the first form, and the [FAQ](docs/marketplace/faq.md) answers common questions.

**Before you remove the app,** turn off the links of your forms: they need the app. See [Before you remove the app](docs/marketplace/getting-started.md#before-you-remove-the-app).

## What the app adds to a project

| What | When | Can it be removed? |
| --- | --- | --- |
| One online form for each published form | **Publish** | Yes, after the form was deleted in the app. Deleting a form turns its online form off. |
| One setup ticket for each published form | **Publish** | Yes, at any time. The app has a button for it. |
| One custom field for each label, named like "Full name (HELP form label)" | Only with **Only my labels** | Yes, when no form uses it. The fields are empty. |
| One user group without members, "HELP form labels (keep empty)" | Only with **Only my labels** | Yes, together with these fields. |

YouTrack asks the project admin to approve such changes. An administrator can approve them for everyone under **Administration → Apps → Custom Helpdesk Forms → Access → Allowed API Endpoints**.

## Privacy

Answers go from the visitor's browser straight to your YouTrack. The app has no server of its own, no telemetry and no license check. Only if you turn on CAPTCHA for a form does its page load Google reCAPTCHA. Forms are stored in extension properties of the project. The [privacy statement](docs/marketplace/privacy.md) has the details.

## Security

Forms are open to everyone who has the link, so the app treats every request as untrusted: it is checked again in YouTrack, answers are written as plain text, and an error refuses the request instead of letting it through. The section "Security" in [CONTRACT.md](CONTRACT.md) says what was reviewed and measured. Please report a vulnerability to the vendor email address on JetBrains Marketplace, not in a public issue.

## Limits

20 forms for each project; 50 fields for each form; 200 choices with up to 255 characters for each list; 10 attachments with up to 10 MB each on your website; 20 fixed values, 10 tags and 20 website domains for each form.

## Development

```
manifest.json, entity-extensions.json   app definition, stored data
backend.js           HTTP endpoints for the builder (forms, online forms, tags, import)
intake.js            the rule that turns a request into a ticket
form-core.js         form model, validation and texts, shared by the rule, the backend, the builder and the website form
widgets/builder/     the builder (no build step, no dependencies):
                       view-list.js, view-editor.js, editor-fields.js, editor-presets.js, view-publish.js   the views
                       online-form.js, label-fields.js, label-dialog.js   YouTrack's page of a form and its labels
                       form-runtime.js, embed.js                          the form for websites
                       api.js, model.js, ui.js, theme.js                  requests, texts, controls
dev/                 development only: a fake YouTrack and the tests
docs/                Marketplace texts and pictures; pages.py makes the HTML versions of the texts
build.py             builds dist/ and custom-helpdesk-forms.zip
CONTRACT.md          how the parts fit together, and what was measured on a real YouTrack
```

Python 3 is all you need. To try the builder without YouTrack:

```sh
python -m http.server 8000
```

Then open `http://127.0.0.1:8000/dev/builder-dev.html`. Its toolbar simulates a declined request, a missing permission and more.

Tests:

```sh
python dev/ui-test.py                     # the builder, with real mouse and keyboard events (needs Edge or Chrome)
python dev/world-test.py                  # several windows, lost answers, open pages, with the real backend and rule
python dev/website-test.py                # the form on a website: addresses, files, drafts, CAPTCHA
dev/runtime-harness/harness.ps1           # the form for websites in an old engine (Windows)
```

`dev/core-test.html` (the form model and YouTrack's page) and `dev/server-test.html` (the rule and the backend) run when you open them from that server.

Build the ZIP that you upload to YouTrack:

```sh
python build.py
```

## License

Copyright 2026 Codeo. Licensed under the [Apache License, Version 2.0](LICENSE). The app includes Ring UI's theme variables (© JetBrains s.r.o., Apache License 2.0); see [NOTICE](NOTICE) and [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## Author

Oğuzhan Cengiz

YouTrack is a trademark of JetBrains s.r.o. Custom Helpdesk Forms is not affiliated with JetBrains.
