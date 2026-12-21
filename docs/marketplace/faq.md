# Custom Helpdesk Forms FAQ

**Does Custom Helpdesk Forms send data outside our YouTrack?**
No, with one exception that you turn on yourself. A form sends its answers from the visitor's browser straight to your YouTrack. The app has no server of its own, no telemetry, no analytics and no license check, and Codeo receives nothing. Only if you turn on CAPTCHA for a form does the visitor's browser also load Google reCAPTCHA, which is the CAPTCHA that YouTrack supports.

**Do people need a YouTrack account to fill in a form?**
No. Anyone who has the link can open the form and send it. YouTrack creates a reporter account for the email address, as it does for every online form, and your replies reach people the same way.

**What is different from YouTrack's own online forms?**
YouTrack's online forms show YouTrack's names: "Summary", "Description" and the names of your project fields. With this app you type the labels yourself and choose where each answer is saved. For example, the question "Full name" can fill the ticket summary. The app also checks required answers and values on the server, and it lets you put the same form on your own website.

**What does the app add to our project?**
For each published form, an online form with the same title, which you also see in **Online Forms**, and one ticket that the setup creates and that you can delete. If the direct link shows only your labels, also one custom field for each label and one user group without members. YouTrack writes the name of a custom field next to its box, so this is the only way to show your labels there. The fields carry the answers to the place you chose and are then emptied. They are private and visible only to the empty group, so neither agents nor customers see them on tickets. You can see the list of fields before they are added. If you do not want them, choose **My labels and YouTrack's names**: the page then shows your labels above YouTrack's own names.

**Can I edit the form in Online Forms, too?**
Change it only in **Custom forms**. YouTrack's own editor (**Edit form** in **Online Forms**) saves as soon as it opens and adds the boxes "Summary" and "Description" to a form that does without them. The list in **Custom forms** then says so and removes them with one click. Until then nothing is lost: what people write into these boxes goes into the description of the ticket.

**What happens to changes that I did not save?**
When you leave the editor inside the app, it asks whether to save them. YouTrack does not let an app stop you when you open another page, go back or close the tab, so the editor keeps your changes in this browser. When you open the form again, or the list of forms, it offers to restore them.

**Why does YouTrack ask me to approve requests?**
The app changes your project with your access rights, and YouTrack asks before an app does that. The question appears at the top of the page. **Approve and don't ask again** answers it once for each kind of change. An administrator can approve the requests for everyone in **Administration > Apps > Custom Helpdesk Forms > Access**.

**Can I change the name "Email address"?**
Not on the direct link. This box belongs to YouTrack, which needs the address to create the ticket and writes the name itself. The same goes for the **Send** button. YouTrack writes both in the language of the person's YouTrack profile, or in its own language when nobody is signed in, whatever language you choose for the form. If the form has another language than your YouTrack, your label stands above the box. If your label says something else, for example "Work email", it is behind the question mark next to the name. On your own website the form shows your label and your button.

**Can the direct link look exactly like the preview?**
It has your title, texts, labels, choices and order of fields, but YouTrack draws the page. Radio buttons and single checkboxes are lists there, dates are typed, help texts open with a question mark, and the button has YouTrack's text. The form on your own website looks like the preview.

**Why do people type dates and numbers on the direct link?**
YouTrack's own date box can save the day before or after the chosen one: it depends on the time of day and the time zone of the person. So a link with only your labels asks for dates in a text box, for example 2026-12-24 (24.12.2026 in German and Turkish forms), and the app checks what people type. The form on your own website has a calendar. Numbers are typed into a text box for a similar reason: YouTrack's own number box reads 1.500 as 1.5, and it saves whole numbers above 2147483647 as other numbers. If your link also shows YouTrack's names, it uses YouTrack's boxes, and the app says so.

**Why am I not asked for my email address on the direct link?**
Because you are signed in to YouTrack. YouTrack's page then makes you the reporter and leaves out its box for the email address, and no setting of an online form changes that. People who are not signed in see the box. Open the link in a private window to see the page as they do. Where your label for the address stands above the box, the page adds "Not asked when you are signed in.", so that people who are signed in know why no box follows.

**Where can an answer be saved?**
In the ticket summary, the ticket description, a custom field of the project, a tag that is added when a checkbox is checked, or a line in the description. Supported custom field types are string, text, integer, float, date, date and time, enum, owned field, version and build. The editor offers only combinations that can be stored, and it says so when a list in the form does not match the values of the project field.

**How are required fields enforced?**
Three times. The form marks them with an asterisk. On your website, the Send button looks inactive until they are filled in, and the form says under each field what is missing. In YouTrack, the app checks every request again and refuses it with a message that names the missing fields, so no ticket is created. Attachments cannot be required, because YouTrack adds them only after the ticket exists.

**Can a ticket show only the fields of its form?**
Yes. Below the list of forms, choose **Show only the fields of each form**. The app adds a list field "Form" with the titles of your forms, and every ticket from a form gets its title there. Each project field that your forms fill is then shown only on tickets of those forms, and on tickets without a form, such as those from email. Fields that every ticket needs, fields with a condition of their own and fields that no form fills stay as they are. A hidden field cannot be filled on that ticket, also not by agents.

**Why do ticket numbers sometimes skip one?**
YouTrack gives a request its number when it arrives, before any app can check it. When the app then refuses the request, for example because a required answer is missing on the direct link, that number is used up. The form on your website checks the answers before it sends them, so there this happens only for requests made by hand. YouTrack does not let an app mark its own fields on the direct link as required, and it does not reuse numbers.

**Do agents work differently with these tickets?**
No. The result is an ordinary ticket in your helpdesk project, with a summary, a description, custom fields, tags and a reporter. Replies, SLA policies and workflows work as before. A workflow rule of your own that reads the summary of new tickets must accept an empty one, because the app may write it after your rule has run.

**What happens when the project changes?**
Tickets keep arriving. If a field or a value was removed, the answer goes into the description instead, and the list of forms shows which forms need attention.

**How do I put a form on my website?**
Open **Share > Show the form on your own website**, allow the domain of your website and paste the code into your page. The code contains the form and needs no files from elsewhere. When you allow a domain, YouTrack also adds it to the allowed origins in its Global Settings, and it stays there. Without this step the form still sends requests, but it cannot show the ticket number or say why YouTrack refused a request.

**What happens to my website when I change a form?**
The direct link shows the new version right away. The code on your website shows the form as it was when you copied it, and its requests are still accepted: the app keeps the last 30 versions. Paste the new code when you want the change there, too. **Advanced > Accept only the latest version** ends the earlier ones.

**How is spam kept out?**
On your website, the form has a hidden field that only programs fill in, and requests that arrive within the first seconds are refused. For both the link and your website you can turn on CAPTCHA. YouTrack needs Google reCAPTCHA keys for that.

**Is it safe to open a form to everyone?**
The app treats everything that arrives as untrusted. It checks each request in YouTrack against your form, and it writes answers into the ticket as plain text: no HTML, images, hidden links or mentions. Web addresses stay links that show their real address. Its messages never say who has an account, and forms can be read and changed only with the **Update Project** permission. As with every online form of YouTrack, somebody who builds a request by hand can also set other project fields of their own new ticket, so do not use a project field alone as proof of an approval. Treat attachments like those of any email from a stranger: the app does not scan them.

**Which languages are supported?**
You write your own texts in any language. The texts that a form adds itself, such as error messages, are in English, German or Turkish. With **YouTrack language of the viewer**, the first choice under **Language**, they adapt by themselves. On your website they have the language of the browser. On the direct link, YouTrack's own texts follow the YouTrack profile of the person, and the app's texts have the language of your YouTrack, which is also what people without an account see. When there are no texts in a language, the form uses English. The builder is in English.

**Can I copy a form to another project or another YouTrack?**
Yes, with **Export backup** and **Import backup**. The imported form gets its own link when you publish it. Answers that were saved to project fields go to the fields with the same names; the editor says so when one is missing.

**What are the limits?**
20 forms for each project; 50 fields for each form; 200 choices with up to 255 characters for each list; 10 attachments with up to 10 MB each on your website (on the direct link, YouTrack's own limits apply); 20 fixed values, 10 tags and 20 website domains for each form; 250 characters in the ticket summary (a longer answer is also kept in full in the description).

**What happens if we remove the app or turn it off?**
Turn off the links first: they need the app. Without it, YouTrack still takes requests through the online forms, but nobody checks them, and answers to a form that shows only your labels stay in fields that nobody sees. Getting Started says how to leave cleanly and how to get such answers back. Removing the app deletes its forms, so export a backup if you may need them again.

**Which YouTrack versions are supported?**
YouTrack 2026.3 or later. The app was tested on YouTrack Cloud.
