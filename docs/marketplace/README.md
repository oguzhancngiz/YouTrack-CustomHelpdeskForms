# JetBrains Marketplace listing: Custom Helpdesk Forms

Texts and pictures for the page of Custom Helpdesk Forms on JetBrains Marketplace. They follow the Marketplace rules
(approval guidelines, best practices for listings, the checklist for YouTrack apps) and were checked claim by claim against
the code. Keep them in step with the app: the YouTrack team tries every feature that the listing names and compares the
names of menus and buttons.

## Where each text goes

| Marketplace field | File | Notes |
| --- | --- | --- |
| Name | — | `Custom Helpdesk Forms` (`title` in `manifest.json`, 21 characters, no name of a JetBrains product). The app ID is `custom-helpdesk-forms`; never change it, YouTrack would treat the app as a new one. |
| Description | [description.html](description.html) | Paste it into the description editor and choose the Marketplace version as the source, so that later uploads do not replace it. The first 40 characters, "Helpdesk forms with your own labels.", are what the preview card shows. |
| Description in the ZIP | `manifest.json` `description` | Plain text. YouTrack shows it under Administration > Apps. |
| Change notes | [change-notes.html](change-notes.html) | `changeNotes` in `manifest.json` is the short version. |
| Tags | [tags.txt](tags.txt) | Helpdesk, Productivity. Not Reporting or Integration: the app has no reports and connects nothing. |
| Getting Started | [getting-started.html](getting-started.html) | The field takes HTML. `python docs/pages.py` makes it from [getting-started.md](getting-started.md). |
| Custom page "FAQ" | [faq.md](faq.md) | Custom pages take Markdown. |
| Privacy Policy, custom page "Privacy" | [privacy.md](privacy.md) | Put https://github.com/oguzhancngiz/YouTrack-CustomHelpdeskForms/blob/main/docs/marketplace/privacy.md, or a page on the vendor's website, into the Privacy Policy field. |
| Media | [screenshots/](screenshots/) | See below. The GIF goes first. |
| Short description | [short-description.txt](short-description.txt) | Not a Marketplace field. For the vendor's website, posts and the description of the repository. |

## Pictures

All screenshots are 1280 × 800 PNG files in the light theme, without the window of the browser. The people, companies and
requests in them are made up. The pages of YouTrack are from YouTrack Cloud. The builder runs in its development preview (`dev/`), so that the
pictures have no real project and no real address; it is the same code that YouTrack shows in this place. In the ticket, the
assignee is hidden, and Online Forms shows only three of the forms of the test project.

The video (2:56, 1920 × 1080, American English voice) shows the same steps as the GIF. It is too large for the repository: it is in the
release package (`5-Video`), with English subtitles (`.srt`). Upload it to YouTube and add the link under Media, after the GIF.

| File | Caption |
| --- | --- |
| demo.gif | All features in 18 steps: from a new form to Online Forms, the ticket with only the fields of its form, your own website, unsaved changes, CAPTCHA and backup. |
| screenshot-1-editor.png | Build the form in the settings of your helpdesk project. The preview changes with every edit. |
| screenshot-2-saved-to.png | Every field has your own label. "Saved to" decides where the answer goes: here the full name becomes the ticket summary. |
| screenshot-3-publish.png | Publish the form and choose what the direct link shows: only your labels, or YouTrack's names, too. |
| screenshot-4-direct-link.png | The direct link as people see it. They need no YouTrack account. |
| screenshot-5-ticket.png | The result is an ordinary ticket with every answer where you want it. "Form" shows which form it came from. |
| screenshot-6-forms.png | All forms of the project: a draft, a paused form and a published one with its link. |
| screenshot-7-website.png | The same form on your own website, with files that people can add and remove. |
| screenshot-8-languages.png | A form can speak English, German or Turkish, or adapt to the language of YouTrack and of the browser. |
| screenshot-9-online-forms.png | Every published form is in YouTrack's Online Forms, too, next to the forms you already have. |
| screenshot-10-fields-on-tickets.png | One click shows on each ticket only the fields of its form. |
| extra/website-required.png | On a website, Send looks inactive until the required answers are there; pressed early, each field says what is missing. |
| extra/unsaved-changes.png | Leaving the editor with unsaved changes asks first. |
| extra/dark-theme.png | The dark theme, for the README. Marketplace pictures should show the default theme. |

## Before you publish

Done:

- [x] The name has no name of a JetBrains product, the description is in English and starts with what the app does.
- [x] Google reCAPTCHA is named wherever the listing speaks about protection against spam. It is off until somebody turns it on.
- [x] Every change to the project needs a click of a project admin, and YouTrack asks before the app makes it
  (`youTrackApiAllowedEndpoints` in the manifest names each kind of change and why the app needs it).
- [x] The description, the FAQ and Getting Started say what the app adds to a project and how to leave without losing answers.
- [x] The license is Apache License 2.0; `LICENSE`, `NOTICE` and `THIRD-PARTY-NOTICES.txt` are in the ZIP.
- [x] Icons: `icon.svg` and `icon-dark.svg` are 40 × 40 px.
- [x] The ZIP has no development files (`build.py` checks it).
- [x] Security review of the rule, the backend, the form for websites and the builder (1.6.0 with attacks on a real YouTrack, and again for 1.6.3); see "Security" in [CONTRACT.md](../../CONTRACT.md).
- [x] `url` in `manifest.json` is the address of the public repository, which an open-source license needs.

Needs the vendor:

- [ ] **Vendor profile:** a website and an email address that work, and the declaration whether the vendor is a trader. The listing
  sends questions to that email address.
- [ ] **License field:** Apache License 2.0, https://github.com/oguzhancngiz/YouTrack-CustomHelpdeskForms/blob/main/LICENSE. Source code: https://github.com/oguzhancngiz/YouTrack-CustomHelpdeskForms, issue tracker: the same address with `/issues`.
- [ ] **Price:** the app is free: choose "Free". The listing names no price.
- [ ] **CAPTCHA with your own keys:** turn it on for one form and send a request through the link and through a website. On
  YouTrack Server it was tried with Google's public test keys: the box shows on the link and on a website, and nothing is accepted
  without the tick. Sending after the tick was only tried against a simulation.
- [ ] Upload the ZIP as a hidden app first and install it from Marketplace on a second YouTrack, to check the paths in
  Getting Started. If nobody answers within 3–4 working days, write to marketplace@jetbrains.com.

Keep out of the listing, because it was not measured or is not true: "secure", "GDPR compliant", "accessible to
everyone", "real time", and promises about how YouTrack's own page looks.
