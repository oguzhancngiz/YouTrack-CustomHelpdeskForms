# Getting started with Custom Helpdesk Forms

Custom Helpdesk Forms needs YouTrack 2026.3 or later and a helpdesk project. An administrator installs it once. After that, project admins build forms in the settings of their helpdesk project.

## Set up (administrators)

1. **Install the app.** Click **Install** on this page and enter the address of your YouTrack, or go to **Administration > Apps** in YouTrack and click **Add app**.
2. **Attach it to your helpdesk projects.** In **Administration > Apps**, open **Custom Helpdesk Forms**, go to **Projects** and click **Manage projects**. Select the helpdesk projects that should have custom forms.
3. **Approve the app's requests (optional).** The app creates and updates online forms and custom fields with the rights of the project admin who uses it, and YouTrack asks that person to approve each kind of change. To approve them for everyone, open the **Access** tab of the app and approve the entries under **Allowed API Endpoints**.

## Your first form (project admins)

4. **Open the builder.** In your helpdesk project, go to **Project settings > Channels** and open **Custom forms**. Click **New form**. You need the **Update Project** permission, and **Read Issue Private Fields** to publish a form that shows only your labels.
5. **Name the form.** Type a title. Under **Language**, choose the language of the texts that the form adds itself, for example error messages. **YouTrack language of the viewer** adapts by itself: the direct link speaks the language of YouTrack, and your website the one of the browser. English, Deutsch and Türkçe are the same everywhere. A new form starts with an email address, a subject and a message.
6. **Change the fields.** Click **Edit** on a field and type your own label, for example "Full name" instead of "Subject". **Saved to** decides where the answer goes: the ticket summary, the ticket description, a project field, a tag, or a line in the description. Turn on **Required** for answers that you must have.
7. **Add fields.** Use the buttons under **Add to form**: basic fields such as a dropdown list or a date, or the custom fields of your project. Drag a field by its handle, or use the arrows, to move it. The preview shows the form as you build it.
8. **Publish the form.** Click **Save and publish…**. Choose what people see on the direct link: **Only my labels**, or your labels together with YouTrack's names. Then click **Publish**. YouTrack may ask you, at the top of the page, to approve the changes. Choose **Approve and don't ask again** for each kind of change; **Approve once** counts for a single change, so it asks again.
9. **Share the link.** Click **Copy link**. Anyone who has the link can fill in the form, without a YouTrack account. To see the page as your customers do, open the link in a private window: YouTrack does not ask people who are signed in for an email address.

## Everyday tasks

- **Change a form:** open it, change it and click **Save changes**. The direct link stays the same and shows the new version.
- **Put the form on your website:** open **Share**, then **Show the form on your own website**. Enter the domain of your website, click **Allow website**, then **Copy code**, and paste the code into your page. **Download as a web page** gives you a complete page instead. After you change the form, paste the new code; pages with the earlier code keep working.
- **Give every ticket the same values:** in the editor, open **Values every ticket gets** and add fixed values for project fields, or tags. Customers do not see them.
- **Show on each ticket only the fields of its form:** below the list of forms, click **Show only the fields of each form** and then **Set up**. Saved forms keep it up to date; **Show all fields again** undoes it.
- **Protect a form against spam:** open **Share**, then **Spam protection (CAPTCHA)**, and click **Turn on CAPTCHA**. YouTrack needs Google reCAPTCHA keys for this. Code that you pasted into a website before then stops working: copy it again and paste the new code. Do the same when the keys change.
- **Stop new requests for a while:** click **Pause** in the list of forms, and **Resume** later.
- **Back up your forms:** click **Export backup** below the list. **Import backup** brings the forms into the same or another project. A backup has no links: publish the imported forms to get new ones.
- **Delete a form:** click **Delete**. Its link is turned off. Tickets that customers already sent stay in the project.

## When something does not work

- **"Not working" or a yellow notice in the list:** the notice says what is wrong, for example that somebody turned off or deleted the online form, and has the button that repairs it.
- **"The project changed, so some answers are not saved where you chose":** somebody renamed or removed a project field or one of its values. Tickets still arrive, with these answers in the description. Click **Fix this form**.
- **The link also shows "Summary" and "Description":** somebody opened the form with **Edit form** in **Online Forms**. YouTrack's editor adds these boxes as soon as it opens, without a click on Save. Click **Remove them** in the list of forms, and change your forms only in **Custom forms**.
- **The link still shows an earlier version:** a request was not approved. Click **Update direct link** and approve it.

## Before you remove the app

Turn off the links first, because they work only with the app. Open **Share** for every published form and either click **Change** to go back to YouTrack's names, or delete the form. Without the app, tickets from a link that shows only your labels arrive without their answers: the answers stay in custom fields that nobody sees.

If the app is already gone, no answer is lost. Go to **Project settings > Custom Fields**, select the fields whose names end with "form label)", and clear **Visible to** in their advanced settings. The answers then show on these tickets.

Forms are stored in the app's own data and are deleted with the app. Click **Export backup** first if you may need them again.
