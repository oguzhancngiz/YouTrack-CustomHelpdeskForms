# Custom Helpdesk Forms privacy statement

Version 1.0. Last updated: December 19, 2026.

## Summary

Custom Helpdesk Forms stores its data inside your YouTrack. People who fill in a form send their answers from their browser straight to your YouTrack. The app sends nothing to Codeo, and Codeo has no access to your YouTrack, to your forms or to the answers. Only if you turn on CAPTCHA for a form does the browser of the person who fills it in also contact Google reCAPTCHA.

## What the app stores and where

**On the project** (extension property `hfStore`):

- The forms: titles, texts, labels, choices, where each answer is saved, fixed values and tags, and up to 30 earlier versions of each form.
- For each form the ID, address and title of its online form, the website domains and the page address that you entered, whether it is paused, and the login of the person who last changed it with the time.
- During the setup of a link, a one-time code that is valid for 15 minutes.

**On online forms, tags and custom fields** (extension properties `hfCarrier`, `hfTag` and `hfLabel`): a random code by which the app recognizes the ones it uses. The codes contain no personal data.

**In the project itself**, if a form shows only your labels on its direct link: one custom field for each label, its set of values when it is a list, and one user group without members. An answer is in such a field only until the app has created the ticket. The app then empties the field.

**On tickets:** the answers, where you chose to save them, and one line that names the form and its version.

**In the browser of a project admin:** changes to a form that were not saved, so that they are not lost when the page is left. They stay in the app's storage of that browser until they are saved or discarded, at most 30 days. Also the form that is open in the builder, so that a reload of the page opens it again.

**In the browser of the person who fills in a form on your website:** a draft of the answers and the address of the page where they were typed, so that they survive a reload. It is kept in the session storage of that browser tab and is deleted after sending or when the tab is closed. The app sets no cookies.

## Personal data

The app processes these kinds of personal data:

- The answers that people give in your forms, including their email address. You decide what a form asks for.
- Files that people attach.
- The logins of project admins who change forms.
- On your website, the language of the browser, for a form that follows it. The app uses it to answer in that language and does not store it.
- The email address of the project admin who creates a link: the setup sends one ticket with it to connect the online form.

YouTrack creates a reporter account for the email address of everyone who sends a form. It does this for every online form, and also when the app then refuses the request, for example because a required answer is missing.

## Who can see the data

- Answers: everyone who can see the ticket, and for private project fields everyone who may see private fields. YouTrack's permissions decide this.
- Forms: project admins with the **Update Project** permission. The title, texts, labels and choices of a published form can be read by anyone who has its link or opens a page with its code. Where the answers are saved, fixed values and tags are not part of the public form, apart from the kind of each field.
- If a form shows your labels together with YouTrack's names, the page also shows the names and values of the project fields that it uses.

## What leaves YouTrack

- **To Codeo or other companies:** nothing. The app has no telemetry, analytics, license check or content delivery network, and loads no code from the internet.
- **To Google, only with CAPTCHA:** if you turn on CAPTCHA for a form, the page loads Google reCAPTCHA with the keys of your YouTrack. Google's privacy policy applies to that service. Tell the people who use your form about it.
- **Backups:** **Export backup** creates a file on the computer of the project admin. It contains the forms, not the answers.

## Retention and deletion

- Answers stay on the tickets until you delete them in YouTrack.
- **Delete** in the list of forms removes a form with its earlier versions. The number of its last version is kept, so that old website code cannot be mistaken for a new form with the same name.
- Removing the app from YouTrack deletes the app's own data, which includes the forms. Online forms, custom fields and the user group stay until you delete them.

## Contact

For questions about this statement, contact Codeo at the email address shown on the vendor profile of Custom Helpdesk Forms on JetBrains Marketplace.
