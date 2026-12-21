/*
 * Copyright 2026 Codeo
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/**
 * Custom Helpdesk Forms – shared form model (utility module).
 *
 * One file, three runtimes:
 *   - the YouTrack JavaScript runtime (backend.js and the intake rule, CommonJS: require('./form-core'));
 *   - the builder widget (browser, window.FormCore);
 *   - the helpdesk form on a website: the builder copies the source of `factory` into the generated code, so
 *     this factory must not use anything outside itself.
 * build.py copies this file to widgets/builder/form-core.js; edit only this copy.
 *
 * Every rule that decides what a submission may contain lives here, so the customer's browser and the server apply
 * the same checks. The server never trusts the browser: the intake rule runs validateSubmission again on the
 * definition stored in the project, not on anything the browser sent.
 *
 * Stored definition of one form (Def)
 *   { title, intro, locale: 'auto'|'en'|'tr'|'de' (see AUTO), submitLabel, successMessage,
 *     fields: [Field], attachments: { enabled, label, maxFiles }, presets: { fields: [Preset], tags: [TagRef] } }
 * Field
 *   { key, label, help, placeholder, required, input, options: [string], maxLength, target: Target }
 * Target
 *   { kind: 'email' }                       the reporter's email address (exactly one field, required)
 *   { kind: 'summary' }                     part of the ticket summary (values joined with ' - ')
 *   { kind: 'description' }                 a paragraph of the ticket description
 *   { kind: 'line' }                        a "Label: value" line under the description
 *   { kind: 'field', id, name, type }       a custom field of the project (id = ProjectCustomField id from REST)
 *   { kind: 'tag', tag: TagRef }            a checkbox that adds a tag when checked
 * Preset (a value every ticket from this form gets)
 *   { target: { kind: 'field', id, name, type }, value: string | [string] }
 * TagRef
 *   { key, name }                           key = the stamp the backend writes on the tag (Tag.extensionProperties)
 *
 * Submission data (what the customer's browser sends inside the envelope): { [field key]: string | [string] | boolean },
 * the cleaned values of validateSubmission, so numbers are canonical ("1500.25") whatever the form's locale.
 *
 * Envelope: the helpdesk form appends a fenced block to the ticket description
 *     ```helpdesk-form
 *     {"v":1,"f":"<form key>","r":<revision>,"d":{...data},"t":<ms on page>,"h":"<honeypot>"}
 *     ```
 * The intake rule reads it, checks it, writes the values to their targets and rebuilds the description without it.
 *
 * Errors that the intake rule raises (workflow.check) start with a machine-readable tag, so the helpdesk form can
 * mark the fields: "HF:<code>:<key,key> Human readable text".
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FormCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function factory() {
  'use strict';

  var VERSION = 1;
  var FENCE = 'helpdesk-form';

  var LIMITS = {
    forms: 20,
    fields: 50,
    options: 200,
    presetFields: 20,
    presetTags: 10,
    // older revisions kept so that pages with older code keep working; a revision is only added when what the
    // page shows changes (see publicDefinition), and the builder warns before one is dropped
    history: 30,
    keyLength: 32,
    label: 120,
    help: 300,
    placeholder: 120,
    option: 255,
    title: 120,
    intro: 2000,
    submitLabel: 40,
    successMessage: 500,
    textDefault: 255,
    textareaDefault: 5000,
    textMax: 20000,
    summary: 250,
    email: 254,
    url: 2000,
    // YouTrack keeps "integer" fields in 32 bits; a larger number would be stored as another one (verified)
    intMin: -2147483648,
    intMax: 2147483647,
    envelope: 100000,
    // the most text one submission can hold, over all fields: JSON may double it (quotes, newlines), and it must
    // still fit in the envelope
    textBudget: 45000,
    maxFiles: 10,
    minFillMs: 2500,
    origins: 20,
    origin: 200,
    pageUrl: 1000
  };

  var INPUTS = ['text', 'textarea', 'email', 'tel', 'url', 'number', 'integer', 'date', 'datetime',
    'select', 'radio', 'multiselect', 'checkbox'];
  var TARGET_KINDS = ['email', 'summary', 'description', 'line', 'field', 'tag'];
  var OPTION_INPUTS = ['select', 'radio', 'multiselect'];
  var TEXT_INPUTS = ['text', 'textarea', 'email', 'tel', 'url'];

  /** Which inputs may feed which target. Custom field types use YouTrack's type ids (fieldType.id in REST). */
  var KIND_INPUTS = {
    email: ['email'],
    summary: ['text', 'email', 'tel', 'url', 'number', 'integer', 'date', 'select', 'radio'],
    description: ['text', 'textarea'],
    line: INPUTS.slice(),
    tag: ['checkbox']
  };
  var FIELD_TYPE_INPUTS = {
    'string': ['text', 'email', 'tel', 'url', 'select', 'radio'],
    'text': ['textarea', 'text'],
    'integer': ['integer'],
    'float': ['number', 'integer'],
    'date': ['date'],
    'date and time': ['datetime'],
    'enum[1]': ['select', 'radio'],
    'enum[*]': ['multiselect'],
    'ownedField[1]': ['select', 'radio'],
    'ownedField[*]': ['multiselect'],
    'version[1]': ['select', 'radio'],
    'version[*]': ['multiselect'],
    'build[1]': ['select', 'radio'],
    'build[*]': ['multiselect']
  };
  /**
   * The type of a label field (see labelField) for each input. Numbers are kept as typed: an "integer" field wraps
   * large numbers and a "float" field rounds them, and the rule checks the format anyway. So are dates: YouTrack's date box
   * sends the chosen day with the time that it is for the person, and the field then keeps the day that this is in UTC, which
   * is another one for hours of every day (in Los Angeles from 4 p.m., in Istanbul until 3 a.m.).
   */
  var LABEL_TYPES = {
    text: 'string', email: 'string', tel: 'string', url: 'string', number: 'string', integer: 'string', textarea: 'text',
    date: 'string', datetime: 'date and time', select: 'enum[1]', radio: 'enum[1]', multiselect: 'enum[*]', checkbox: 'enum[1]'
  };
  /**
   * The name of a label field: "Full name (HELP form label)", "Full name (HELP form label 2)". People see the label; the
   * name is for searches and for the list of custom fields, where it says what the field is for.
   */
  var LABEL_NAME_RE = /\([^()]+ form label( \d+)?\)$/;
  /** Custom field types whose values come from a bundle: options must be values of that bundle. */
  var BUNDLE_TYPES = ['enum[1]', 'enum[*]', 'ownedField[1]', 'ownedField[*]', 'version[1]', 'version[*]',
    'build[1]', 'build[*]'];

  /**
   * Date fields that the SLA policies of a helpdesk project set (or clear) on every new ticket. The names are fixed in
   * the workflow that YouTrack generates for a policy (verified), so a value from a form would always be overwritten.
   */
  var SLA_FIELDS = ['first reply', 'next reply', 'resolution time'];
  /** Fewest characters a valid value of these inputs has; a lower maximum length would refuse every value. */
  var MIN_LENGTH = { email: 6, url: 8, tel: 3 };

  var KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
  var FORM_KEY_RE = /^[a-z][a-z0-9-]{1,31}$/;
  var ENTITY_ID_RE = /^\d{1,9}-\d{1,12}$/;
  var STAMP_RE = /^[A-Za-z0-9_-]{8,64}$/;
  var EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
  var NUMBER_RE = /^-?\d{1,15}(\.\d{1,10})?$/;
  var INTEGER_RE = /^-?\d{1,15}$/;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/;
  var PAGE_URL_RE = /^(https?):\/\/([^\/?#\s]+)([\/?#][^\s\x00-\x1f\x7f<>"`\\]*)?$/i;
  var URL_RE = /^https?:\/\/[^\s<>"]{1,2000}$/i;
  var TEL_RE = /^[0-9+()\-.\s\/]{3,40}$/;
  // A website domain as YouTrack's "Target domains" of an online form take it: host name and optional port, no
  // protocol and no path (YouTrack docs, Online Forms).
  var DOMAIN_RE = /^(?=.{1,200}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/;
  // YouTrack drops square brackets from workflow.check messages, so the tag is written without them
  var ERROR_RE = /^\s*\[?HF:([A-Za-z]+):([a-z0-9_,]*)\]?\s([\s\S]*)$/;

  // ------------------------------------------------------------------ texts

  var MESSAGES = {
    en: {
      requiredLegend: 'Fields marked with * are required.',
      required: 'Fill in this field.',
      requiredCheckbox: 'Select this box to continue.',
      requiredChoice: 'Choose at least one option.',
      email: 'Enter an email address like name@example.com.',
      emailLetters: 'Use only the letters a-z in the email address, not letters such as ş, ü or é.',
      number: 'Enter a number, such as 1500 or 12.5.',
      integer: 'Enter a whole number, such as 12.',
      integerRange: 'Enter a whole number between {min} and {max}.',
      digits: 'Use at most 15 digits before the decimal point and 10 after it.',
      date: 'Enter a date.',
      datetime: 'Enter a date and time.',
      url: 'Enter a web address that starts with https://.',
      tel: 'Enter a phone number using digits, spaces and + ( ) -.',
      option: 'Choose one of the options.',
      tooLong: 'Shorten this text to {max} characters or fewer.',
      errorSummary: 'Check the fields below:',
      send: 'Send',
      sending: 'Sending…',
      success: 'Thank you. We received your request.',
      successId: 'Your request number is {id}.',
      sentUnconfirmed: 'Your request was sent, but this page cannot confirm that it arrived. If you do not hear from us, please contact us another way.',
      // YouTrack's own page of the online form
      pageSignedIn: 'Not asked when you are signed in.',
      pageChoose: 'Choose one of: {options}',
      pageChooseSome: 'Choose from: {options}',
      pageWrite: 'Write one of: {options}',
      pageAlso: 'Please write these in the box below, too:',
      pageMore: 'More information',
      pageMoreOptions: '{n} more',
      sendAnother: 'Send another request',
      network: 'The request could not be sent. Check your connection and try again.',
      unconfirmed: 'We could not confirm that your request arrived. Before you send it again, check your email for a confirmation from us.',
      unavailable: 'This form is not available right now. Try again later.',
      captcha: 'Confirm that you are not a robot, then send again.',
      captchaSetup: 'This form cannot be sent right now because its spam protection is not set up.',
      captchaBlocked: 'The spam protection (Google reCAPTCHA) did not load. Wait a moment and send again, or allow it in your browser. If that does not help, contact us another way.',
      server: 'Something went wrong on our side. Try again in a few minutes.',
      files: 'Attachments',
      filesHint: 'Up to {n} files, 10 MB each.',
      fileHint: 'One file, up to 10 MB.',
      tooManyFiles: 'Attach {n} files or fewer.',
      fileTooLarge: '{name} is larger than 10 MB.',
      fileChanged: '{name} was changed or moved after you chose it. Choose it again.',
      removeFile: 'Remove {name}',
      filesRefused: 'This form cannot take attachments right now. Send it again without files.',
      leaveEmpty: 'Leave this field empty.',
      yes: 'Yes',
      no: 'No',
      choose: 'Choose…',
      dateFormat: 'YYYY-MM-DD',
      // intake rule
      srvRequired: 'Fill in these fields: {labels}.',
      srvInvalid: 'Check these fields: {labels}.',
      srvReload: 'If you do not see one of them, reload the page.',
      srvOptions: 'Choose one of these: {options}.',
      srvDate: 'Enter a date like 2026-12-24.',
      srvGone: 'This form is no longer available.',
      srvUnknown: 'This form is no longer available. Reload the page and try again.',
      srvOld: 'This form has been updated. Reload the page and send it again.',
      srvPaused: 'This form is not accepting requests right now.',
      srvBad: 'The form data could not be read. Reload the page and try again.',
      srvEmail: 'Enter a valid email address.',
      srvSpam: 'Your request could not be sent. Reload the page and try again.',
      srvTooFast: 'Wait a few seconds, then send the form again.',
      srvSummary: 'Summary',
      srvSubmittedVia: 'Sent with the form "{title}" (version {rev}).'
    },
    tr: {
      requiredLegend: '* ile işaretli alanların doldurulması zorunludur.',
      required: 'Bu alanı doldurun.',
      requiredCheckbox: 'Devam etmek için bu kutuyu işaretleyin.',
      requiredChoice: 'En az bir seçenek seçin.',
      email: 'ad@ornek.com gibi bir e-posta adresi girin.',
      emailLetters: 'E-posta adresinde yalnızca a-z harflerini kullanın; ş, ü veya é gibi harfler olmaz.',
      number: '1500 veya 12,5 gibi bir sayı girin.',
      integer: '12 gibi bir tam sayı girin.',
      integerRange: '{min} ile {max} arasında bir tam sayı girin.',
      digits: 'Virgülden önce en fazla 15, sonra en fazla 10 rakam kullanın.',
      date: 'Bir tarih girin.',
      datetime: 'Bir tarih ve saat girin.',
      url: 'https:// ile başlayan bir web adresi girin.',
      tel: 'Telefon numarasını rakam, boşluk ve + ( ) - ile girin.',
      option: 'Seçeneklerden birini seçin.',
      tooLong: 'Bu metni en fazla {max} karaktere kısaltın.',
      errorSummary: 'Aşağıdaki alanları kontrol edin:',
      send: 'Gönder',
      sending: 'Gönderiliyor…',
      success: 'Teşekkürler. Talebinizi aldık.',
      successId: 'Talep numaranız: {id}.',
      sentUnconfirmed: 'Talebiniz gönderildi, ancak bu sayfa bize ulaştığını doğrulayamıyor. Bizden yanıt almazsanız lütfen başka bir yoldan ulaşın.',
      pageSignedIn: 'Giriş yaptıysanız sorulmaz.',
      pageChoose: 'Şunlardan birini seçin: {options}',
      pageChooseSome: 'Şunlardan seçin: {options}',
      pageWrite: 'Şunlardan birini yazın: {options}',
      pageAlso: 'Lütfen aşağıdaki kutuya şunları da yazın:',
      pageMore: 'Diğer bilgiler',
      pageMoreOptions: '{n} seçenek daha',
      sendAnother: 'Yeni bir talep gönder',
      network: 'Talep gönderilemedi. Bağlantınızı kontrol edip tekrar deneyin.',
      unconfirmed: 'Talebinizin ulaştığını doğrulayamadık. Tekrar göndermeden önce e-postanıza bizden bir onay gelip gelmediğine bakın.',
      unavailable: 'Bu form şu anda kullanılamıyor. Daha sonra tekrar deneyin.',
      captcha: 'Robot olmadığınızı onaylayın, ardından tekrar gönderin.',
      captchaSetup: 'Bu formun spam koruması kurulmadığı için şu anda gönderilemiyor.',
      captchaBlocked: 'Spam koruması (Google reCAPTCHA) yüklenmedi. Biraz bekleyip yeniden gönderin ya da tarayıcınızda buna izin verin. İşe yaramazsa bize başka bir yoldan ulaşın.',
      server: 'Bizim tarafımızda bir sorun oluştu. Birkaç dakika sonra tekrar deneyin.',
      files: 'Ekler',
      filesHint: 'En fazla {n} dosya, her biri en çok 10 MB.',
      fileHint: 'Bir dosya, en çok 10 MB.',
      tooManyFiles: 'En fazla {n} dosya ekleyin.',
      fileTooLarge: '{name} 10 MB\'tan büyük.',
      fileChanged: '{name} siz seçtikten sonra değişti veya taşındı. Dosyayı yeniden seçin.',
      removeFile: '{name} dosyasını kaldır',
      filesRefused: 'Bu form şu anda dosya eki kabul etmiyor. Formu dosya eklemeden tekrar gönderin.',
      leaveEmpty: 'Bu alanı boş bırakın.',
      yes: 'Evet',
      no: 'Hayır',
      choose: 'Seçin…',
      dateFormat: 'GG.AA.YYYY',
      srvRequired: 'Şu alanları doldurun: {labels}.',
      srvInvalid: 'Şu alanları kontrol edin: {labels}.',
      srvReload: 'Bunlardan birini görmüyorsanız sayfayı yenileyin.',
      srvOptions: 'Şunlardan birini seçin: {options}.',
      srvDate: '24.12.2026 gibi bir tarih girin.',
      srvGone: 'Bu form artık kullanılmıyor.',
      srvUnknown: 'Bu form artık kullanılmıyor. Sayfayı yenileyip tekrar deneyin.',
      srvOld: 'Bu form güncellendi. Sayfayı yenileyip tekrar gönderin.',
      srvPaused: 'Bu form şu anda talep kabul etmiyor.',
      srvBad: 'Form verisi okunamadı. Sayfayı yenileyip tekrar deneyin.',
      srvEmail: 'Geçerli bir e-posta adresi girin.',
      srvSpam: 'Talebiniz gönderilemedi. Sayfayı yenileyip tekrar deneyin.',
      srvTooFast: 'Birkaç saniye bekleyip formu tekrar gönderin.',
      srvSummary: 'Özet',
      srvSubmittedVia: '"{title}" formuyla gönderildi (sürüm {rev}).'
    },
    de: {
      requiredLegend: 'Mit * markierte Felder sind Pflichtfelder.',
      required: 'Füllen Sie dieses Feld aus.',
      requiredCheckbox: 'Aktivieren Sie dieses Kästchen, um fortzufahren.',
      requiredChoice: 'Wählen Sie mindestens eine Option.',
      email: 'Geben Sie eine E-Mail-Adresse wie name@beispiel.de ein.',
      emailLetters: 'Verwenden Sie in der E-Mail-Adresse nur die Buchstaben a-z, keine Buchstaben wie ä, ß oder é.',
      number: 'Geben Sie eine Zahl wie 1500 oder 12,5 ein.',
      integer: 'Geben Sie eine ganze Zahl wie 12 ein.',
      integerRange: 'Geben Sie eine ganze Zahl zwischen {min} und {max} ein.',
      digits: 'Verwenden Sie höchstens 15 Stellen vor und 10 nach dem Komma.',
      date: 'Geben Sie ein Datum ein.',
      datetime: 'Geben Sie Datum und Uhrzeit ein.',
      url: 'Geben Sie eine Webadresse ein, die mit https:// beginnt.',
      tel: 'Geben Sie eine Telefonnummer aus Ziffern, Leerzeichen und + ( ) - ein.',
      option: 'Wählen Sie eine der Optionen.',
      tooLong: 'Kürzen Sie diesen Text auf höchstens {max} Zeichen.',
      errorSummary: 'Prüfen Sie die folgenden Felder:',
      send: 'Senden',
      sending: 'Wird gesendet…',
      success: 'Vielen Dank. Wir haben Ihre Anfrage erhalten.',
      successId: 'Ihre Anfragenummer lautet {id}.',
      sentUnconfirmed: 'Ihre Anfrage wurde gesendet, aber diese Seite kann nicht bestätigen, dass sie angekommen ist. Wenn Sie nichts von uns hören, kontaktieren Sie uns bitte auf einem anderen Weg.',
      pageSignedIn: 'Wird nicht abgefragt, wenn Sie angemeldet sind.',
      pageChoose: 'Wählen Sie eine dieser Optionen: {options}',
      pageChooseSome: 'Wählen Sie aus: {options}',
      pageWrite: 'Schreiben Sie eine dieser Optionen: {options}',
      pageAlso: 'Bitte geben Sie im Feld unten auch Folgendes an:',
      pageMore: 'Weitere Angaben',
      pageMoreOptions: '{n} weitere',
      sendAnother: 'Weitere Anfrage senden',
      network: 'Die Anfrage konnte nicht gesendet werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
      unconfirmed: 'Wir konnten nicht bestätigen, dass Ihre Anfrage angekommen ist. Bevor Sie sie erneut senden, prüfen Sie, ob Sie eine Bestätigung von uns per E-Mail erhalten haben.',
      unavailable: 'Dieses Formular ist zurzeit nicht verfügbar. Versuchen Sie es später erneut.',
      captcha: 'Bestätigen Sie, dass Sie kein Roboter sind, und senden Sie das Formular dann erneut.',
      captchaSetup: 'Dieses Formular kann zurzeit nicht gesendet werden, weil sein Spamschutz nicht eingerichtet ist.',
      captchaBlocked: 'Der Spamschutz (Google reCAPTCHA) wurde nicht geladen. Warten Sie einen Moment und senden Sie noch einmal, oder erlauben Sie ihn im Browser. Hilft das nicht, kontaktieren Sie uns auf anderem Weg.',
      server: 'Bei uns ist ein Fehler aufgetreten. Versuchen Sie es in einigen Minuten erneut.',
      files: 'Anhänge',
      filesHint: 'Bis zu {n} Dateien, je höchstens 10 MB.',
      fileHint: 'Eine Datei, höchstens 10 MB.',
      tooManyFiles: 'Fügen Sie höchstens {n} Dateien an.',
      fileTooLarge: '{name} ist größer als 10 MB.',
      fileChanged: '{name} wurde nach der Auswahl geändert oder verschoben. Wählen Sie die Datei noch einmal aus.',
      removeFile: '{name} entfernen',
      filesRefused: 'Dieses Formular kann zurzeit keine Anhänge annehmen. Senden Sie es ohne Dateien erneut.',
      leaveEmpty: 'Lassen Sie dieses Feld leer.',
      yes: 'Ja',
      no: 'Nein',
      choose: 'Auswählen…',
      dateFormat: 'TT.MM.JJJJ',
      srvRequired: 'Füllen Sie diese Felder aus: {labels}.',
      srvInvalid: 'Prüfen Sie diese Felder: {labels}.',
      srvReload: 'Wenn Sie eines davon nicht sehen, laden Sie die Seite neu.',
      srvOptions: 'Wählen Sie eine dieser Optionen: {options}.',
      srvDate: 'Geben Sie ein Datum wie 24.12.2026 ein.',
      srvGone: 'Dieses Formular ist nicht mehr verfügbar.',
      srvUnknown: 'Dieses Formular ist nicht mehr verfügbar. Laden Sie die Seite neu und versuchen Sie es erneut.',
      srvOld: 'Dieses Formular wurde aktualisiert. Laden Sie die Seite neu und senden Sie es erneut.',
      srvPaused: 'Dieses Formular nimmt zurzeit keine Anfragen an.',
      srvBad: 'Die Formulardaten konnten nicht gelesen werden. Laden Sie die Seite neu und versuchen Sie es erneut.',
      srvEmail: 'Geben Sie eine gültige E-Mail-Adresse ein.',
      srvSpam: 'Ihre Anfrage konnte nicht gesendet werden. Laden Sie die Seite neu und versuchen Sie es erneut.',
      srvTooFast: 'Warten Sie einige Sekunden und senden Sie das Formular dann erneut.',
      srvSummary: 'Zusammenfassung',
      srvSubmittedVia: 'Gesendet mit dem Formular "{title}" (Version {rev}).'
    }
  };

  /**
   * The language of a form whose texts follow the person who looks at it: the browser on a website, YouTrack on its own
   * page. Whoever shows or stores a text turns such a definition into one with a language first (inLanguage); only what
   * people type is read without one, and then a value that two languages read differently is refused.
   */
  var AUTO = 'auto';

  function locale(value) {
    return has(MESSAGES, value) ? value : 'en';
  }

  /** The language of a tag such as "de-DE" or "tr_TR", when there are texts in it, or ''. */
  function languageOf(tag) {
    var code = typeof tag === 'string' ? tag.slice(0, 2).toLowerCase() : '';
    return has(MESSAGES, code) ? code : '';
  }

  /** `def` with texts in `lang` when it has no language of its own; otherwise `def` itself. */
  function inLanguage(def, lang) {
    if (def.locale !== AUTO) return def;
    var copy = {};
    Object.keys(def).forEach(function (key) { copy[key] = def[key]; });
    copy.locale = locale(lang);
    return copy;
  }

  /** Turkish and German write "1.500,25" and "24.12.2026"; English writes "1,500.25" and has no one order for dates. */
  function usesComma(loc) {
    return locale(loc) !== 'en';
  }

  function t(loc, id, params) {
    var table = MESSAGES[locale(loc)];
    var text = Object.prototype.hasOwnProperty.call(table, id) ? table[id] : MESSAGES.en[id] || id;
    if (params) {
      // a label can be a question: "Fill in these fields: What do you need?" without a period after it
      text = text.replace(/\{(\w+)\}(\.?)/g, function (all, name, dot) {
        if (!Object.prototype.hasOwnProperty.call(params, name)) return all;
        var value = String(params[name]);
        return value + (/[?!…]$/.test(value) ? '' : dot);
      });
    }
    return text;
  }

  // ------------------------------------------------------------------ small helpers

  function has(obj, key) {
    return obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  /** Text without control characters (newlines and tabs are kept when `multiline`), trimmed, at most `max` characters. */
  function cleanText(value, max, multiline) {
    if (value === null || value === undefined) return '';
    var text = String(value).replace(/\r\n?/g, '\n');
    // soft line breaks from word processors and slides are line breaks too
    if (multiline) text = text.replace(/[\u000B\u000C\u2028\u2029]/g, '\n');
    text = multiline
      ? text.replace(/[\u0000-\u0008\u000E-\u001F\u007F]/g, '')
      : text.replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, ' ');
    text = text.trim();
    return text.length > max ? text.slice(0, max) : text;
  }

  function clampInt(value, min, max, fallback) {
    // an object from a request made by hand must not run its own toString or valueOf here
    var n = typeof value === 'number' ? value : typeof value === 'string' ? parseInt(value, 10) : NaN;
    if (!isFinite(n)) return fallback;
    n = Math.round(n);
    return n < min ? min : n > max ? max : n;
  }

  function validDate(y, m, d) {
    var date = new Date(Date.UTC(+y, +m - 1, +d));
    return date.getUTCFullYear() === +y && date.getUTCMonth() === +m - 1 && date.getUTCDate() === +d && +y >= 1900 && +y <= 2999;
  }

  /**
   * A date typed by a person, as "2026-12-24", or "". With the year first it reads the same everywhere. Otherwise the day
   * comes first in Turkish and German, and in every language when there are dots; with slashes both orders exist in English, so
   * one of the numbers has to show which is the day.
   */
  function readDate(text, loc) {
    var iso = function (y, m, d) { return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2); };
    var m = /^(\d{4})[-.\/ ]+(\d{1,2})[-.\/ ]+(\d{1,2})$/.exec(text);
    if (m) return iso(m[1], m[2], m[3]);
    m = /^(\d{1,2})[-.\/ ]+(\d{1,2})[-.\/ ]+(\d{4})$/.exec(text);
    if (!m) return '';
    if (usesComma(loc) || (loc === AUTO && text.indexOf('.') > 0) || +m[1] > 12 || +m[1] === +m[2]) return iso(m[3], m[2], m[1]);
    return +m[2] > 12 ? iso(m[3], m[1], m[2]) : '';
  }

  /**
   * A number typed by a person, as a plain decimal string ("1500", "12.5"), or null.
   * English: "1,500.25" or "1500.25"; a comma is only a thousands separator. Turkish and German: "1.500,25", "12,5" or "12.5";
   * a dot followed by exactly three digits groups thousands, unless the number starts with 0 ("0.500" is a half).
   * Values that could be read two ways are refused.
   */
  function parseNumber(text, loc) {
    var s = String(text).trim();
    if (loc === AUTO) {
      var point = parseNumber(s, 'en');
      var comma = parseNumber(s, 'de');
      return point === null ? comma : comma === null || comma === point ? point : null;
    }
    if (usesComma(loc)) {
      if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
      else if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) return null;
      else if (s.split(',').length === 2) s = s.replace(',', '.');
    } else if (/^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) {
      s = s.replace(/,/g, '');
    } else if (s.indexOf(',') >= 0) {
      return null;
    }
    return NUMBER_RE.test(s) ? s : null;
  }

  /** Whether a text is a number, only with more digits than NUMBER_RE takes. */
  function tooManyDigits(text) {
    return /^-?\d+([.,]\d+)*$/.test(text) && (/\d{16}/.test(text.replace(/[.,]/g, '')) || /[.,]\d{11,}$/.test(text));
  }

  /** Whether a whole number (INTEGER_RE) fits an "integer" field. */
  function fitsInteger(text) {
    return +text >= LIMITS.intMin && +text <= LIMITS.intMax;
  }

  /**
   * Whether the number a field stores still shows what was typed: true for "1500.250" and 1500.25, false for "007" and
   * 7, or when digits were rounded away.
   */
  function sameNumber(text, stored) {
    var s = String(text);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0') s = '0';
    var shown = String(stored);
    // 1e-7: NUMBER_RE allows at most 10 decimals
    if (shown.indexOf('e-') >= 0) shown = (+stored).toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
    return s === shown;
  }

  /** What is wrong with an email address that matches EMAIL_RE: an error code or ''. */
  function emailProblem(text, isReporter) {
    var at = text.lastIndexOf('@');
    if (/^\.|\.\.|\.$/.test(text.slice(0, at))) return 'email';
    var labels = text.slice(at + 1).split('.');
    for (var i = 0; i < labels.length; i++) if (!labels[i] || /^-|-$/.test(labels[i])) return 'email';
    // YouTrack does not take other letters in the address of a reporter
    return isReporter && /[^\x21-\x7e]/.test(text) ? 'emailLetters' : '';
  }

  /**
   * The domain part of what an admin typed ("https://www.example.com/contact", "www.example.com",
   * "example.com:8443"): lowercase host and optional port, or '' when it is not a usable domain.
   */
  function cleanDomain(value) {
    var s = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
    if (/[@\s\\]/.test(s)) return '';
    s = s.split(/[/?#]/)[0].replace(/\.$/, '');
    var port = /:(\d{1,5})$/.exec(s);
    if (port && (+port[1] < 1 || +port[1] > 65535)) return '';
    return DOMAIN_RE.test(s) ? s : '';
  }

  /**
   * The address of the web page that shows a form, as the builder offers it for copying and opening: http or https,
   * a usable domain, no user name. '' for anything else, so that no other kind of link can be stored.
   */
  function cleanPageUrl(value) {
    var s = typeof value === 'string' ? value.trim() : '';
    var m = s.length <= LIMITS.pageUrl ? PAGE_URL_RE.exec(s) : null;
    var domain = m ? cleanDomain(m[2]) : '';
    return domain ? m[1].toLowerCase() + '://' + domain + (m[3] || '') : '';
  }

  /** Random id for stamps and nonces. Uses crypto when it exists (browsers); the backend passes its own source. */
  function randomId(length, source) {
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var out = '';
    var bytes = null;
    if (!source && typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      bytes = new Uint8Array(length);
      crypto.getRandomValues(bytes);
    }
    for (var i = 0; i < length; i++) {
      var r = bytes ? bytes[i] : Math.floor((source || Math.random)() * 256);
      out += alphabet.charAt(r % alphabet.length);
    }
    return out;
  }

  // ------------------------------------------------------------------ definition

  /**
   * `soft`: the definition still works (the rule copes with it), so it must not stop the import of a backup or of
   * older versions that were fine when they were made. A changed form is not saved with it.
   */
  function issue(errors, path, code, message, soft) {
    var entry = { path: path, code: code, message: message };
    if (soft) entry.soft = true;
    errors.push(entry);
  }

  /** The maximum length a text input gets when the admin sets none. `target`: where its value is saved. */
  function defaultMaxLength(input, target) {
    if (input === 'email') return LIMITS.email;
    if (input === 'textarea') return LIMITS.textareaDefault;
    if (target && target.kind === 'summary') return LIMITS.summary;
    return input === 'url' ? LIMITS.url : LIMITS.textDefault;
  }

  function longestMaxLength(input) {
    return input === 'email' ? LIMITS.email : input === 'url' ? LIMITS.url : LIMITS.textMax;
  }

  function isSlaField(target) {
    return isObject(target) && target.type === 'date and time' && SLA_FIELDS.indexOf(String(target.name).trim().toLowerCase()) >= 0;
  }

  /** Whether the admin may save `input` to a target. */
  function inputFits(input, target) {
    if (!isObject(target)) return false;
    var allowed = target.kind === 'field'
      ? (has(FIELD_TYPE_INPUTS, target.type) ? FIELD_TYPE_INPUTS[target.type] : [])
      : KIND_INPUTS[target.kind] || [];
    return allowed.indexOf(input) >= 0;
  }

  /**
   * Whether a value from `input` can be written to a custom field of type `type`. Wider than FIELD_TYPE_INPUTS: it is
   * used when the type of a field was changed in YouTrack after the form was made, so that forms keep working.
   */
  function inputWrites(input, type) {
    if (inputFits(input, { kind: 'field', type: type })) return true;
    if (type === 'text') return input !== 'checkbox';
    if (type === 'string') return input !== 'checkbox' && input !== 'textarea';
    if (type === 'date' || type === 'date and time') return input === 'date' || input === 'datetime';
    return /\[\*\]$/.test(type) && has(FIELD_TYPE_INPUTS, type) && (input === 'select' || input === 'radio');
  }

  function normalizeTarget(raw) {
    if (!isObject(raw) || TARGET_KINDS.indexOf(raw.kind) < 0) return null;
    if (raw.kind === 'field') {
      return {
        kind: 'field',
        id: cleanText(raw.id, 40, false),
        name: cleanText(raw.name, 200, false),
        type: cleanText(raw.type, 40, false)
      };
    }
    if (raw.kind === 'tag') {
      var tag = isObject(raw.tag) ? raw.tag : {};
      return { kind: 'tag', tag: { key: cleanText(tag.key, 64, false), name: cleanText(tag.name, 200, false) } };
    }
    return { kind: raw.kind };
  }

  function normalizeField(raw) {
    var src = isObject(raw) ? raw : {};
    var input = INPUTS.indexOf(src.input) >= 0 ? src.input : 'text';
    var field = {
      key: cleanText(src.key, LIMITS.keyLength, false),
      label: cleanText(src.label, LIMITS.label, false),
      help: cleanText(src.help, LIMITS.help, true),
      placeholder: cleanText(src.placeholder, LIMITS.placeholder, false),
      required: src.required === true,
      input: input,
      options: [],
      maxLength: 0,
      target: normalizeTarget(src.target)
    };
    if (OPTION_INPUTS.indexOf(input) >= 0 && Array.isArray(src.options)) {
      for (var i = 0; i < src.options.length && field.options.length < LIMITS.options + 1; i++) {
        field.options.push(cleanText(src.options[i], LIMITS.option, false));
      }
    }
    if (TEXT_INPUTS.indexOf(input) >= 0) {
      field.maxLength = input === 'email' ? LIMITS.email
        : clampInt(src.maxLength, 1, longestMaxLength(input), defaultMaxLength(input, field.target));
    }
    return field;
  }

  function normalizePreset(raw) {
    var src = isObject(raw) ? raw : {};
    var target = normalizeTarget(src.target);
    var value = Array.isArray(src.value)
      ? src.value.slice(0, LIMITS.options).map(function (v) { return cleanText(v, LIMITS.option, false); })
      : cleanText(src.value, LIMITS.textareaDefault, true);
    return { target: target, value: value };
  }

  /** A list entry that cleanText would cut to LIMITS.option characters, shortened for a message, or ''. */
  function tooLongOption(list) {
    for (var i = 0; Array.isArray(list) && i < list.length && i <= LIMITS.options; i++) {
      if (cleanText(list[i], LIMITS.option + 1, false).length > LIMITS.option) return cleanText(list[i], 40, false) + '…';
    }
    return '';
  }

  /** What is wrong with a fixed value for a custom field of type `type`, or '' when it fits. */
  function presetProblem(type, value) {
    var multi = /\[\*\]$/.test(type);
    if (multi) return Array.isArray(value) && value.length && value.every(Boolean) ? '' : 'choose at least one value.';
    if (Array.isArray(value) || !value) return 'enter a value.';
    if (type === 'integer') {
      if (!INTEGER_RE.test(value)) return 'enter a whole number, such as 12.';
      return fitsInteger(value) ? '' : 'enter a whole number between ' + LIMITS.intMin + ' and ' + LIMITS.intMax + '.';
    }
    if (type === 'float') {
      if (!NUMBER_RE.test(value)) return 'enter a number with a point for decimals, such as 12.5.';
      return sameNumber(value.replace(/^(-?)0+(?=\d)/, '$1'), parseFloat(value)) ? '' : 'enter a number with at most 15 digits.';
    }
    if (type === 'date') {
      var dm = DATE_RE.exec(value);
      return dm && validDate(dm[1], dm[2], dm[3]) ? '' : 'enter a date as YYYY-MM-DD.';
    }
    if (type === 'date and time') {
      var tm = DATETIME_RE.exec(value);
      return tm && validDate(tm[1], tm[2], tm[3]) && isFinite(Date.parse(value)) ? '' : 'enter a date and time as YYYY-MM-DDTHH:MM with a time zone, such as 2026-12-31T14:30+03:00.';
    }
    return '';
  }

  function slaMessage(name) {
    return 'YouTrack\'s SLA policies set "' + name + '" on every new ticket, so a value from the form would be lost. Choose another field.';
  }

  /** The most characters a value of this field can have in the ticket. */
  function longestValue(field) {
    if (field.maxLength) return field.maxLength;
    if (OPTION_INPUTS.indexOf(field.input) < 0) return 40;
    return field.options.reduce(function (most, option) {
      return field.input === 'multiselect' ? most + option.length + 3 : Math.max(most, option.length);
    }, 0);
  }

  /** Whether a fixed value can be written to a custom field of type `type`. */
  function presetFits(type, value) {
    return has(FIELD_TYPE_INPUTS, type) && !presetProblem(type, value);
  }

  /**
   * Rebuilds a form definition from known fields only and lists every problem that stops it from being saved.
   * Returns { def, errors: [{ path, code, message }] }. Paths look like 'fields.3.target'.
   * The builder shows the errors; the backend refuses to store a definition that has any.
   */
  function normalizeDefinition(raw) {
    var src = isObject(raw) ? raw : {};
    var errors = [];
    var def = {
      title: cleanText(src.title, LIMITS.title, false),
      intro: cleanText(src.intro, LIMITS.intro, true),
      locale: src.locale === AUTO ? AUTO : locale(src.locale),
      submitLabel: cleanText(src.submitLabel, LIMITS.submitLabel, false),
      successMessage: cleanText(src.successMessage, LIMITS.successMessage, true),
      fields: [],
      attachments: { enabled: false, label: '', maxFiles: 3 },
      presets: { fields: [], tags: [] }
    };
    if (!def.title) issue(errors, 'title', 'title', 'Give the form a title.');

    var rawFields = Array.isArray(src.fields) ? src.fields : [];
    if (rawFields.length > LIMITS.fields) issue(errors, 'fields', 'tooMany', 'A form can have at most ' + LIMITS.fields + ' fields.');
    var keys = Object.create(null);
    var emailCount = 0;
    var requiredSummary = 0;
    var textTotal = 0;
    var most = { size: 0, path: 'fields' }; // the field that takes the most of it
    var fieldTargets = Object.create(null); // custom field name (lowercase) -> who writes it
    for (var i = 0; i < rawFields.length && i < LIMITS.fields; i++) {
      var f = normalizeField(rawFields[i]);
      var p = 'fields.' + i;
      def.fields.push(f);
      var name = f.label || ('Field ' + (i + 1));
      if (!KEY_RE.test(f.key)) issue(errors, p + '.key', 'key', name + ': the key must start with a letter and use only a-z, 0-9 and _.');
      else if (keys[f.key] === true) issue(errors, p + '.key', 'keyDuplicate', name + ': another field already uses the key "' + f.key + '".');
      keys[f.key] = true;
      var size = longestValue(f);
      textTotal += size;
      if (size > most.size) most = { size: size, path: p + (f.maxLength ? '.maxLength' : '.options') };
      if (!f.label) issue(errors, p + '.label', 'label', 'Field ' + (i + 1) + ': enter a label.');

      if (TEXT_INPUTS.indexOf(f.input) >= 0 && f.input !== 'email') {
        var rawMax = isObject(rawFields[i]) ? rawFields[i].maxLength : undefined;
        var least = MIN_LENGTH[f.input] || 1;
        if (rawMax !== undefined && rawMax !== null && rawMax !== '' && !(+rawMax >= least && +rawMax <= longestMaxLength(f.input))) {
          issue(errors, p + '.maxLength', 'maxLength', name + ': the maximum length must be between ' + least + ' and ' + longestMaxLength(f.input) + '.', true);
        }
      }

      if (OPTION_INPUTS.indexOf(f.input) >= 0) {
        var longOption = tooLongOption(isObject(rawFields[i]) ? rawFields[i].options : null);
        if (longOption) issue(errors, p + '.options', 'optionTooLong', name + ': the option "' + longOption + '" is longer than ' + LIMITS.option + ' characters.');
        if (!f.options.length) issue(errors, p + '.options', 'options', name + ': add at least one option.');
        if (f.options.length > LIMITS.options) issue(errors, p + '.options', 'options', name + ': at most ' + LIMITS.options + ' options.');
        var seen = Object.create(null);
        for (var o = 0; o < f.options.length; o++) {
          if (!f.options[o]) issue(errors, p + '.options', 'optionEmpty', name + ': an option is empty.');
          else if (seen[f.options[o].toLowerCase()] === true) issue(errors, p + '.options', 'optionDuplicate', name + ': the option "' + f.options[o] + '" is listed twice.');
          seen[f.options[o].toLowerCase()] = true;
        }
      }

      var tg = f.target;
      if (!tg) {
        issue(errors, p + '.target', f.required ? 'requiredUnmapped' : 'unmapped', f.required
          ? name + ' is required: choose where its value is saved in the ticket before you save the form.'
          : name + ': choose where its value is saved in the ticket.');
        continue;
      }
      if (tg.kind === 'field') {
        if (!ENTITY_ID_RE.test(tg.id) || !tg.name) issue(errors, p + '.target', 'fieldRef', name + ': choose a custom field of the project.');
        else if (!has(FIELD_TYPE_INPUTS, tg.type)) issue(errors, p + '.target', 'fieldType', name + ': fields of type "' + tg.type + '" cannot be filled from a form.');
        else if (isSlaField(tg)) issue(errors, p + '.target', 'slaField', name + ': ' + slaMessage(tg.name), true);
        else if (!inputFits(f.input, tg)) issue(errors, p + '.input', 'inputType', name + ': a ' + tg.type + ' field needs one of these inputs: ' + FIELD_TYPE_INPUTS[tg.type].join(', ') + '.');
        else if (fieldTargets[tg.name.toLowerCase()]) issue(errors, p + '.target', 'targetDuplicate', name + ': ' + fieldTargets[tg.name.toLowerCase()] + ' already fills the field "' + tg.name + '". Each custom field can be filled by one form field only.');
        if (tg.name) fieldTargets[tg.name.toLowerCase()] = fieldTargets[tg.name.toLowerCase()] || name;
      } else {
        if (!inputFits(f.input, tg)) issue(errors, p + '.input', 'inputKind', name + ': this target needs one of these inputs: ' + KIND_INPUTS[tg.kind].join(', ') + '.');
        if (tg.kind === 'tag' && (!STAMP_RE.test(tg.tag.key) || !tg.tag.name)) issue(errors, p + '.target', 'tagRef', name + ': choose a tag.');
      }
      if (tg.kind === 'email') {
        emailCount++;
        if (emailCount > 1) {
          issue(errors, p + '.target', 'emailTwice', name + ': another field is already saved as the reporter\'s email address, and a ticket has only one. Save this field somewhere else.');
        }
        if (!f.required) issue(errors, p + '.required', 'emailRequired', name + ': the email address is always required.');
      }
      if (tg.kind === 'summary' && f.required) requiredSummary++;
    }
    if (!emailCount) issue(errors, 'fields', 'email', 'The form needs an email field whose value is saved as the reporter\'s email address.');
    if (!requiredSummary) issue(errors, 'fields', 'summary', 'At least one required field must be saved to the ticket summary.');
    if (textTotal > LIMITS.textBudget) {
      issue(errors, most.path, 'tooBig', 'The fields of this form can hold about ' + textTotal + ' characters together, more than one ticket can take (' + LIMITS.textBudget + '). Lower the maximum length of some text fields, or shorten long lists of options.');
    }

    var att = isObject(src.attachments) ? src.attachments : {};
    def.attachments = {
      enabled: att.enabled === true,
      label: cleanText(att.label, LIMITS.label, false),
      maxFiles: clampInt(att.maxFiles, 1, LIMITS.maxFiles, 3)
    };

    var presets = isObject(src.presets) ? src.presets : {};
    var pf = Array.isArray(presets.fields) ? presets.fields : [];
    if (pf.length > LIMITS.presetFields) issue(errors, 'presets.fields', 'tooMany', 'At most ' + LIMITS.presetFields + ' fixed values.');
    for (var j = 0; j < pf.length && j < LIMITS.presetFields; j++) {
      var preset = normalizePreset(pf[j]);
      def.presets.fields.push(preset);
      var pt = preset.target;
      var pp = 'presets.fields.' + j;
      if (!pt || pt.kind !== 'field' || !ENTITY_ID_RE.test(pt.id) || !pt.name || !has(FIELD_TYPE_INPUTS, pt.type)) {
        issue(errors, pp, 'presetRef', 'Fixed value ' + (j + 1) + ': choose a custom field.');
        continue;
      }
      var rawValue = isObject(pf[j]) ? pf[j].value : null;
      var longValue = tooLongOption(rawValue);
      var problem = isSlaField(pt) ? slaMessage(pt.name)
        : longValue ? 'the value "' + longValue + '" is longer than ' + LIMITS.option + ' characters.'
          : Array.isArray(rawValue) && rawValue.length > LIMITS.options ? 'choose at most ' + LIMITS.options + ' values.'
            : presetProblem(pt.type, preset.value);
      // a number that is written but not exactly kept, or a field that is overwritten, never broke a ticket
      var soft = isSlaField(pt) || (pt.type === 'integer' && INTEGER_RE.test(preset.value)) || (pt.type === 'float' && NUMBER_RE.test(preset.value));
      if (problem) issue(errors, isSlaField(pt) ? pp : pp + '.value', 'presetValue', 'Fixed value for ' + pt.name + ': ' + problem, soft);
      if (fieldTargets[pt.name.toLowerCase()]) {
        issue(errors, pp, 'targetDuplicate', 'Fixed value for ' + pt.name + ': ' + fieldTargets[pt.name.toLowerCase()] + ' already fills this field. Remove one of them.');
      }
      fieldTargets[pt.name.toLowerCase()] = fieldTargets[pt.name.toLowerCase()] || 'another fixed value';
    }
    var ptags = Array.isArray(presets.tags) ? presets.tags : [];
    if (ptags.length > LIMITS.presetTags) issue(errors, 'presets.tags', 'tooMany', 'At most ' + LIMITS.presetTags + ' tags.');
    for (var k = 0; k < ptags.length && k < LIMITS.presetTags; k++) {
      var tag = isObject(ptags[k]) ? ptags[k] : {};
      var ref = { key: cleanText(tag.key, 64, false), name: cleanText(tag.name, 200, false) };
      def.presets.tags.push(ref);
      if (!STAMP_RE.test(ref.key) || !ref.name) issue(errors, 'presets.tags.' + k, 'tagRef', 'Tag ' + (k + 1) + ': choose a tag.');
    }
    return { def: def, errors: errors };
  }

  /** A new form definition with the minimum YouTrack needs: an email field and a required summary field. */
  function newDefinition(loc) {
    var words = {
      en: ['Support request', 'Your email address', 'Subject', 'Message'],
      tr: ['Destek talebi', 'E-posta adresiniz', 'Konu', 'Mesajınız'],
      de: ['Supportanfrage', 'Ihre E-Mail-Adresse', 'Betreff', 'Nachricht']
    }[locale(loc)];
    return normalizeDefinition({
      title: words[0],
      locale: locale(loc),
      fields: [
        { key: 'email', label: words[1], input: 'email', required: true, target: { kind: 'email' } },
        { key: 'subject', label: words[2], input: 'text', required: true, target: { kind: 'summary' } },
        { key: 'message', label: words[3], input: 'textarea', required: false, target: { kind: 'description' } }
      ]
    }).def;
  }

  // ------------------------------------------------------------------ store (Project extension property)

  /**
   * The project's store, kept as JSON in a Project extension property.
   * { v, rev, forms: { [formKey]: Form }, pending: { [formKey]: { nonce, expires } },
   *   last: { [formKey]: the last version of a deleted form } }
   * Form
   *   { key, status: 'live'|'paused', rev, def: Def (published), history: [{ rev, def }],
   *     carrier: { uuid, formId, title, stamp, bound: boolean, boundAt, setupIssue, page: Page | null,
   *       other: Page | null: the page that an update is about to show, and afterwards the one before it,
   *       past: { [field id]: until when }, the label fields of pages before that (normalizeTimes) },
   *     origins: [origin], pageUrl: address of the page that shows the form or '', labels: the direct link shows only
   *     the labels of the form (it then needs label fields), updatedAt, updatedBy }
   * Page (what YouTrack's own page of the online form shows; null until the builder filled it)
   *   { rev, boxes: [field key], more: boolean, fields: { [field key]: { id, name, stamp } }, own: { [field key]: name } }
   *     rev: the revision it shows; boxes: the fields that have a box of their own there; more: whether it asks for
   *     the others in the text above its description box (see pagePlan); fields: the boxes that are label fields
   *     (labelField), with the stamp by which the rule knows them (ProjectCustomField.hfLabel, set by the backend);
   *     own: the names of the custom fields that the other boxes belong to; lang: the language of the app's texts there,
   *     only for a form without a language of its own (AUTO). Only in `other`: next: true while an update is under way,
   *     until: how long requests from the page before the last update still count as such
   * Only the backend writes it; the intake rule reads it (and writes `carrier.bound` when a carrier is connected).
   */
  function normalizeStore(raw) {
    var src = isObject(raw) ? raw : {};
    // `last`: the last version of every deleted form, so that a new form with the same key goes on counting from there
    // `claims`: label fields that an update is about to give another name; `formField`: see normalizeFormField
    var store = { v: VERSION, rev: clampInt(src.rev, 0, 1e9, 0), forms: {}, pending: {}, claims: normalizeTimes(src.claims),
      formField: normalizeFormField(src.formField), last: Object.create(null) };
    Object.keys(isObject(src.last) ? src.last : {}).forEach(function (key) {
      if (FORM_KEY_RE.test(key) && clampInt(src.last[key], 1, 1e9, 0)) store.last[key] = clampInt(src.last[key], 1, 1e9, 0);
    });
    var forms = isObject(src.forms) ? src.forms : {};
    var count = 0;
    Object.keys(forms).forEach(function (key) {
      if (!FORM_KEY_RE.test(key) || count >= LIMITS.forms) return;
      var f = isObject(forms[key]) ? forms[key] : {};
      var norm = normalizeDefinition(f.def);
      var history = [];
      (Array.isArray(f.history) ? f.history : []).slice(0, LIMITS.history).forEach(function (h) {
        if (isObject(h) && clampInt(h.rev, 1, 1e9, 0)) history.push({ rev: clampInt(h.rev, 1, 1e9, 0), def: normalizeDefinition(h.def).def });
      });
      var carrier = isObject(f.carrier) ? f.carrier : {};
      store.forms[key] = {
        key: key,
        status: f.status === 'paused' ? 'paused' : 'live',
        rev: clampInt(f.rev, 1, 1e9, 1),
        def: norm.def,
        history: history,
        carrier: {
          uuid: /^[0-9a-f-]{36}$/i.test(carrier.uuid || '') ? String(carrier.uuid).toLowerCase() : '',
          formId: ENTITY_ID_RE.test(carrier.formId || '') ? carrier.formId : '',
          title: cleanText(carrier.title, LIMITS.title, false),
          stamp: STAMP_RE.test(carrier.stamp || '') ? carrier.stamp : '',
          bound: carrier.bound === true,
          boundAt: clampInt(carrier.boundAt, 0, 1e15, 0),
          setupIssue: /^[A-Za-z0-9_-]{1,40}-\d{1,9}$/.test(carrier.setupIssue || '') ? carrier.setupIssue : '',
          page: normalizePage(carrier.page),
          // the page that is about to be shown, and afterwards the one before it (see usedPage in intake.js)
          other: normalizePage(carrier.other),
          past: normalizeTimes(carrier.past)
        },
        // website domains (host[:port]); older stores kept full origins, which cleanDomain turns into domains
        origins: (Array.isArray(f.origins) ? f.origins : []).map(cleanDomain).filter(function (d, i, all) {
          return d && all.indexOf(d) === i;
        }).slice(0, LIMITS.origins),
        pageUrl: cleanPageUrl(f.pageUrl),
        labels: f.labels === true,
        updatedAt: clampInt(f.updatedAt, 0, 1e15, 0),
        updatedBy: cleanText(f.updatedBy, 100, false)
      };
      count++;
    });
    var pending = isObject(src.pending) ? src.pending : {};
    Object.keys(pending).forEach(function (key) {
      var p = pending[key];
      if (FORM_KEY_RE.test(key) && isObject(p) && STAMP_RE.test(p.nonce || '')) {
        store.pending[key] = { nonce: p.nonce, expires: clampInt(p.expires, 0, 1e15, 0) };
      }
    });
    return store;
  }

  /**
   * Label fields that get no other name for a while: { [field id]: until when }. `past` of a carrier: those of pages before
   * `other`, which people may still have open. `claims` of the store: those that an update is about to rename.
   */
  /**
   * The project field that tells which form a ticket came from: { on, name, values: { [form key]: name of its value } }. While
   * `on`, the rule writes it first, and the builder shows the project fields that forms fill only on tickets of those forms
   * (form-field.js).
   */
  function normalizeFormField(raw) {
    var src = isObject(raw) ? raw : {};
    var values = {};
    Object.keys(isObject(src.values) ? src.values : {}).slice(0, 1000).forEach(function (key) {
      var name = cleanText(src.values[key], LIMITS.option, false);
      if (FORM_KEY_RE.test(key) && name) values[key] = name;
    });
    return { on: src.on === true, name: cleanText(src.name, LIMITS.label, false), values: values };
  }

  function normalizeTimes(raw) {
    var times = {};
    Object.keys(isObject(raw) ? raw : {}).slice(0, 1000).forEach(function (id) {
      var until = clampInt(raw[id], 0, 1e15, 0);
      if (until && ENTITY_ID_RE.test(id)) times[id] = until;
    });
    return times;
  }

  function normalizePage(raw) {
    if (!isObject(raw) || !Array.isArray(raw.boxes)) return null;
    var rev = clampInt(raw.rev, 0, 1e9, 0);
    if (!rev) return null;
    var page = {
      rev: rev,
      boxes: raw.boxes.filter(function (key, i, all) {
        return typeof key === 'string' && KEY_RE.test(key) && all.indexOf(key) === i;
      }).slice(0, LIMITS.fields),
      more: raw.more === true,
      fields: {},
      own: {} // { [field key]: name of the custom field that its box belongs to }
    };
    if (has(MESSAGES, raw.lang)) page.lang = raw.lang;
    if (raw.next === true) page.next = true;
    if (clampInt(raw.until, 0, 1e15, 0)) page.until = clampInt(raw.until, 0, 1e15, 0);
    page.boxes.forEach(function (key) {
      var own = isObject(raw.own) && has(raw.own, key) ? cleanText(raw.own[key], 200, false) : '';
      if (own) page.own[key] = own;
      var box = isObject(raw.fields) && has(raw.fields, key) ? raw.fields[key] : null;
      if (!isObject(box) || !ENTITY_ID_RE.test(box.id || '')) return;
      var name = cleanText(box.name, 300, false);
      if (name) page.fields[key] = { id: box.id, name: name, stamp: STAMP_RE.test(box.stamp || '') ? box.stamp : '' };
    });
    return page;
  }

  /** The definition a submission with revision `rev` must be checked against, or null when that revision is unknown. */
  function definitionForRevision(form, rev) {
    if (!form) return null;
    if (rev === form.rev) return form.def;
    for (var i = 0; i < form.history.length; i++) {
      if (form.history[i].rev === rev) return form.history[i].def;
    }
    return null;
  }

  // ------------------------------------------------------------------ YouTrack's own page of the online form

  /**
   * How YouTrack's own page of an online form asks for the fields of a form. It has one box each for the email address,
   * the summary and the description, and one for every custom field of the project that was put there; it cannot show
   * other inputs. Returns field keys in form order:
   *   boxes  fields with a box of their own
   *   rest   fields that the page asks for in the text above its description box
   * `usable(field)`: whether a custom field can have its box there (the builder knows the project).
   * `labeled(field)`: whether the field has a label field, whatever it is saved to.
   */
  function pagePlan(def, usable, labeled) {
    var plan = { boxes: [], rest: [] };
    var first = { summary: null, description: null };
    var hasLabel = function (field) { return !!labeled && !!labeled(field); };
    def.fields.forEach(function (field) {
      if (hasLabel(field)) return;
      var kind = field.target ? field.target.kind : '';
      // YouTrack always requires the summary, so a required field is the better one for it
      if (kind === 'summary' && (!first.summary || (field.required && !first.summary.required))) first.summary = field;
      if (kind === 'description' && !first.description) first.description = field;
    });
    def.fields.forEach(function (field) {
      var kind = field.target ? field.target.kind : '';
      var box = kind === 'email' || hasLabel(field) || field === first.summary || field === first.description ||
        (kind === 'field' && (!usable || !!usable(field)));
      (box ? plan.boxes : plan.rest).push(field.key);
    });
    return plan;
  }

  /**
   * The label field of a form field: a custom field of the project whose box on YouTrack's page looks like the field in
   * the form. YouTrack writes the name of the custom field next to its box, so the name is the label (with the "*" of a
   * required field, written as YouTrack does it). It only carries the answer: the rule saves it where the form says and empties the field.
   * Returns { title, type, values, hint }: the name that YouTrack shows, the type, the values of a list, and the text
   * for an empty box or ''.
   */
  function labelField(def, field) {
    var list = OPTION_INPUTS.indexOf(field.input) >= 0;
    var yesNo = field.required ? [t(def.locale, 'yes')] : [t(def.locale, 'yes'), t(def.locale, 'no')];
    var values = list ? field.options.slice() : field.input === 'checkbox' ? yesNo : [];
    return {
      title: field.label + (field.required ? '*' : ''),
      type: LABEL_TYPES[field.input],
      values: values,
      hint: field.placeholder || (values.length ? t(def.locale, 'choose') : field.input === 'date' ? t(def.locale, 'dateFormat') : '')
    };
  }

  // ------------------------------------------------------------------ submissions

  /**
   * Checks submitted data against a definition. Used by the helpdesk form before sending and by the intake rule.
   * `options.strictKeys`: data keys that the definition does not have are errors (server).
   * `options.canonical`: the data is the `values` of an earlier check, as the helpdesk form puts them in the envelope
   *   (server). Numbers must then be in the canonical form ("1500.25": dot decimal, no grouping) and are not read with
   *   the form's locale rules a second time: in Turkish and German, "2,750" becomes "2.750", which those rules would read as
   *   2750. Dates are read with locale rules, too; the other checks give the same result when repeated.
   * Returns { values: { key: string | [string] | boolean }, errors: [{ key, code }] }; `values` holds only valid,
   * non-empty values, cleaned.
   */
  function validateSubmission(def, data, options) {
    var opts = options || {};
    var src = isObject(data) ? data : {};
    var values = {};
    var errors = [];
    var known = Object.create(null);
    def.fields.forEach(function (field) {
      known[field.key] = true;
      var raw = has(src, field.key) ? src[field.key] : undefined;
      var error = null;
      var value;
      if (field.input === 'checkbox') {
        value = raw === true || raw === 'true';
        if (raw !== undefined && typeof raw !== 'boolean' && raw !== 'true' && raw !== 'false') error = 'bad';
        else if (field.required && !value) error = 'requiredCheckbox';
        if (!error && value) values[field.key] = true;
      } else if (field.input === 'multiselect') {
        var list = raw === undefined || raw === null || raw === '' ? [] : Array.isArray(raw) ? raw : null;
        if (!list) error = 'bad';
        else {
          var picked = [];
          // longer than the list of the form: it has values that the form does not offer
          if (list.length > field.options.length) error = 'option';
          for (var i = 0; i < list.length && !error; i++) {
            if (typeof list[i] !== 'string') {
              error = 'bad';
              break;
            }
            var item = cleanText(list[i], LIMITS.option, false);
            if (field.options.indexOf(item) < 0) error = 'option';
            else if (picked.indexOf(item) < 0) picked.push(item);
          }
          if (!error && field.required && !picked.length) error = 'requiredChoice';
          if (!error && picked.length) values[field.key] = picked;
        }
      } else {
        if (raw !== undefined && raw !== null && typeof raw !== 'string' && typeof raw !== 'number') error = 'bad';
        var multiline = field.input === 'textarea';
        // numbers and dates have no length of their own: their format says what is wrong
        var limit = field.maxLength || (OPTION_INPUTS.indexOf(field.input) >= 0 ? LIMITS.option : LIMITS.textMax + 1);
        // pages with older code allowed links that are a little longer; URL_RE still limits them
        if (opts.canonical && field.input === 'url') limit = LIMITS.textMax;
        var text = error ? '' : cleanText(raw, LIMITS.textMax + 1, multiline);
        // invisible characters that come along when an address is copied from a web page or a mail program
        if (field.input === 'email') text = text.replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim();
        if (!error && text.length > limit) error = field.options.length ? 'option' : 'tooLong';
        else if (!error && !text) {
          if (field.required) error = 'required';
        } else if (!error) {
          if (field.input === 'email') {
            if (text.length > LIMITS.email || !EMAIL_RE.test(text)) error = 'email';
            // stricter on the page only: the rule must not refuse what a page with older code let through
            else if (!opts.canonical) error = emailProblem(text, !!field.target && field.target.kind === 'email') || null;
          } else if (field.input === 'number') {
            var number = opts.canonical ? (NUMBER_RE.test(text) ? text : null) : parseNumber(text, def.locale);
            if (number === null) error = tooManyDigits(text) ? 'digits' : 'number';
            else text = number;
          } else if (field.input === 'integer') {
            if (!INTEGER_RE.test(text)) error = !/^-?\d+$/.test(text) ? 'integer' : savedAsInteger(field) ? 'integerRange' : 'digits';
            // only on the page; the rule keeps such a number in the description instead of refusing the ticket
            else if (!opts.canonical && savedAsInteger(field) && !fitsInteger(text)) error = 'integerRange';
          } else if (field.input === 'date') {
            if (!opts.canonical) text = readDate(text, def.locale);
            var dm = DATE_RE.exec(text);
            if (!dm || !validDate(dm[1], dm[2], dm[3])) error = 'date';
          } else if (field.input === 'datetime') {
            var tm = DATETIME_RE.exec(text);
            if (!tm || !validDate(tm[1], tm[2], tm[3]) || +tm[4] > 23 || +tm[5] > 59 || (tm[6] && +tm[6] > 59) || !isFinite(Date.parse(text))) error = 'datetime';
          } else if (field.input === 'url') {
            if (!URL_RE.test(text)) error = 'url';
          } else if (field.input === 'tel') {
            if (!TEL_RE.test(text)) error = 'tel';
          } else if (field.input === 'select' || field.input === 'radio') {
            if (field.options.indexOf(text) < 0) error = 'option';
          }
          if (!error) values[field.key] = text;
        }
      }
      if (error) errors.push({ key: field.key, code: error });
    });
    if (opts.strictKeys) {
      Object.keys(src).forEach(function (key) {
        if (known[key] !== true) errors.push({ key: key, code: 'unknown' });
      });
    }
    return { values: values, errors: errors };
  }

  /** `field` comes from a definition or from publicDefinition, which keeps `integer` instead of the field's type. */
  function savedAsInteger(field) {
    var target = field.target;
    return !!target && target.kind === 'field' && (target.type === 'integer' || target.integer === true);
  }

  /** Message for a field error from validateSubmission. */
  function fieldErrorMessage(def, field, code) {
    if (code === 'integerRange') return t(def.locale, 'integerRange', { min: LIMITS.intMin, max: LIMITS.intMax });
    if (code === 'tooLong') return t(def.locale, 'tooLong', { max: field.maxLength });
    if (code === 'bad' || code === 'unknown') return t(def.locale, 'required');
    return t(def.locale, code);
  }

  function fieldByKey(def, key) {
    for (var i = 0; i < def.fields.length; i++) if (def.fields[i].key === key) return def.fields[i];
    return null;
  }

  /**
   * A value as text for the ticket (summary, description lines). Numbers are stored canonical ("2.750" is 2.75), so
   * Turkish and German forms show them with a decimal comma, as the customer typed them; "2.750" would read as 2750 there.
   * Dates are stored as 2026-12-20; those forms show them as 20.12.2026. Times keep their offset from UTC.
   */
  function displayValue(def, field, value) {
    if (value === true) return t(def.locale, 'yes');
    if (value === false) return t(def.locale, 'no');
    if (Array.isArray(value)) return value.join(', ');
    if (field && field.input === 'number' && usesComma(def.locale) && NUMBER_RE.test(String(value))) {
      return String(value).replace('.', ',');
    }
    if (field && (field.input === 'date' || field.input === 'datetime') && usesComma(def.locale)) {
      var dm = DATE_RE.exec(String(value));
      if (dm) return dm[3] + '.' + dm[2] + '.' + dm[1];
      var tm = DATETIME_RE.exec(String(value));
      if (tm) return tm[3] + '.' + tm[2] + '.' + tm[1] + ' ' + tm[4] + ':' + tm[5] + ' (' + (tm[7] === 'Z' ? 'UTC' : 'UTC' + tm[7]) + ')';
    }
    return String(value);
  }

  function summaryParts(def, values) {
    var parts = [];
    def.fields.forEach(function (field) {
      if (field.target && field.target.kind === 'summary' && has(values, field.key)) {
        parts.push(cleanText(displayValue(def, field, values[field.key]), LIMITS.textMax, false));
      }
    });
    return parts;
  }

  function summaryText(def, values) {
    return summaryParts(def, values).join(' - ');
  }

  /** `text` with at most `max` characters, ending in '…' when it was cut; never half of an emoji. */
  function shorten(text, max) {
    if (text.length <= max) return text;
    var end = max - 1;
    if (end > 0 && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
    return text.slice(0, end).replace(/\s+$/, '') + '…';
  }

  /**
   * The ticket summary: the values of the summary fields in form order, joined with ' - ', at most LIMITS.summary
   * characters. When it is longer, the longest values are shortened first, so that a short one is never pushed out,
   * and composeDescription repeats the full values.
   */
  function composeSummary(def, values) {
    var parts = summaryParts(def, values);
    if (parts.join(' - ').length <= LIMITS.summary) return parts.join(' - ');
    var room = LIMITS.summary - 3 * (parts.length - 1);
    var lengths = parts.map(function (part) { return part.length; }).sort(function (a, b) { return a - b; });
    var i = 0;
    while (lengths[i] <= room / (lengths.length - i)) room -= lengths[i++];
    var most = Math.floor(room / (lengths.length - i));
    return parts.map(function (part) { return shorten(part, most); }).join(' - ');
  }

  /**
   * Text that YouTrack's Markdown shows as typed. Inline markup characters are escaped, and so is markup that only
   * counts at the start of a line (headings, lists, quotes). A backslash does not stop YouTrack from turning
   * "@login" into a mention (verified), which would let a customer notify YouTrack users, so a zero-width space
   * goes after every @ that does not follow a letter or digit: ".@login" and "_@login" are mentions, too (verified), and
   * "name@example.com" is not.
   */
  function escapeMarkdown(text) {
    return String(text)
      .replace(/[\\`*_[\]<>~|]/g, '\\$&')
      .replace(/&(?=#?[A-Za-z0-9]{1,31};)/g, '\\&')
      .replace(/^(\s*)([#+=>-])/gm, '$1\\$2')
      .replace(/^(\s*\d{1,9})([.)])/gm, '$1\\$2')
      .replace(/(^|[^A-Za-z0-9])@(?=[^\s@])/g, '$1@\u200B');
  }

  /**
   * A web address inside <…>, where Markdown changes nothing: escaping would put extra characters into the link. An @
   * that could start a mention is written as %40, which is the same address. The address must have no space, < or >.
   */
  function autolink(address) {
    return '<' + address.replace(/([^A-Za-z0-9])@/g, '$1%40') + '>';
  }

  /** A web address found in a text, without the punctuation that ends the sentence or the bracket around it. */
  function trimAddress(text) {
    // in one pass: a text of 20,000 brackets must not keep the rule busy, because YouTrack stops rules that take too long
    var open = text.split('(').length;
    var close = text.split(')').length;
    var end = text.length;
    for (; end > 0; end--) {
      var last = text.charAt(end - 1);
      if (last === ')' && close > open) close--;
      else if (".,;:!?']".indexOf(last) < 0) break;
    }
    return text.slice(0, end);
  }

  /** escapeMarkdown for one line; web addresses that it would change are written as autolinks. */
  function escapeLine(line) {
    var find = /https?:\/\/[^\s<>"]+/gi;
    var out = '';
    var from = 0;
    var match;
    while ((match = find.exec(line))) {
      var address = trimAddress(match[0]);
      if (URL_RE.test(address) && escapeMarkdown(address) !== address) {
        out += escapeMarkdown(line.slice(from, match.index)) + autolink(address);
        from = match.index + address.length;
      }
    }
    return out + escapeMarkdown(line.slice(from));
  }

  /** Like escapeMarkdown, for several lines. Indentation becomes non-breaking spaces: it would start a code block. */
  function escapeMultiline(text) {
    return String(text).split('\n').map(function (line) {
      return escapeLine(line).replace(/^[ \t]+/, function (indent) {
        return indent.replace(/\t/g, '    ').replace(/ /g, '\u00A0');
      });
    }).join('  \n');
  }

  /** A value as Markdown for the ticket description. */
  function markdownValue(def, field, value) {
    var text = displayValue(def, field, value);
    return field && field.input === 'url' && URL_RE.test(text) ? autolink(text) : escapeMultiline(text);
  }

  /**
   * The ticket description: description paragraphs, then "Label: value" lines (with the summary fields too when the
   * summary had to be shortened), then which form sent it.
   */
  function composeDescription(def, values, meta) {
    var blocks = [];
    def.fields.forEach(function (field) {
      if (field.target && field.target.kind === 'description' && has(values, field.key)) {
        blocks.push(markdownValue(def, field, values[field.key]));
      }
    });
    var lines = [];
    var shortened = summaryText(def, values).length > LIMITS.summary;
    def.fields.forEach(function (field) {
      var kind = field.target ? field.target.kind : '';
      if ((kind === 'line' || (shortened && kind === 'summary')) && has(values, field.key)) {
        lines.push('**' + escapeMarkdown(field.label) + ':** ' + markdownValue(def, field, values[field.key]));
      }
    });
    if (lines.length) blocks.push(lines.join('  \n'));
    if (meta && meta.title) {
      blocks.push('_' + escapeMarkdown(t(def.locale, 'srvSubmittedVia', { title: meta.title, rev: meta.rev })) + '_');
    }
    return blocks.join('\n\n');
  }

  // ------------------------------------------------------------------ envelope

  function encodeEnvelope(payload) {
    return '```' + FENCE + '\n' + JSON.stringify(payload) + '\n```';
  }

  /**
   * Finds the envelope at the end of a description.
   * Returns { found: false } when there is none, { found: true, error: true } when it cannot be read, or
   * { found: true, payload: { v, f, r, d, t, h, l, bind } }. `l`: the language that the person saw, for a form without one.
   */
  function parseEnvelope(description) {
    var text = String(description || '');
    var start = text.lastIndexOf('```' + FENCE + '\n');
    if (start < 0) return { found: false };
    var body = text.slice(start + FENCE.length + 4);
    var end = body.lastIndexOf('\n```');
    if (end < 0 || body.length > LIMITS.envelope) return { found: true, error: true };
    var parsed;
    try {
      parsed = JSON.parse(body.slice(0, end));
    } catch (e) {
      return { found: true, error: true };
    }
    if (!isObject(parsed) || parsed.v !== VERSION) return { found: true, error: true };
    var payload = {
      v: VERSION,
      f: typeof parsed.f === 'string' && FORM_KEY_RE.test(parsed.f) ? parsed.f : '',
      r: clampInt(parsed.r, 0, 1e9, 0),
      d: isObject(parsed.d) ? parsed.d : {},
      t: clampInt(parsed.t, 0, 1e12, 0),
      h: typeof parsed.h === 'string' ? parsed.h.slice(0, 200) : '',
      l: languageOf(parsed.l),
      bind: typeof parsed.bind === 'string' && STAMP_RE.test(parsed.bind) ? parsed.bind : ''
    };
    if (!payload.f) return { found: true, error: true };
    return { found: true, payload: payload };
  }

  // ------------------------------------------------------------------ errors raised by the intake rule

  /** "HF:<code>:<key,key> <message>". Keys are field keys of the definition (KEY_RE), never text from a request. */
  function formatError(code, keys, message) {
    var safe = (keys || []).filter(function (key) { return KEY_RE.test(key); });
    return 'HF:' + code + ':' + safe.join(',') + ' ' + message;
  }

  /** Reads an error text from the intake rule: { code, keys: [], message } or null when it is not one of ours. */
  function parseError(text) {
    var m = ERROR_RE.exec(String(text || ''));
    if (!m) return null;
    return { code: m[1], keys: m[2] ? m[2].split(',').filter(Boolean) : [], message: m[3] };
  }

  // ------------------------------------------------------------------ what the page with the form gets

  /** Targets reduced to their kind, plus `integer: true` for a field that holds only 32-bit whole numbers. */
  function publicTarget(target) {
    if (!target) return { kind: 'line' };
    return savedAsInteger({ target: target }) ? { kind: 'field', integer: true } : { kind: target.kind };
  }

  /**
   * The part of a form that the page with the form needs. The page does not get the names of the project's custom fields
   * or tags.
   */
  function publicDefinition(def) {
    return {
      title: def.title,
      intro: def.intro,
      locale: def.locale,
      submitLabel: def.submitLabel,
      successMessage: def.successMessage,
      attachments: { enabled: def.attachments.enabled, label: def.attachments.label, maxFiles: def.attachments.maxFiles },
      fields: def.fields.map(function (f) {
        return {
          key: f.key, label: f.label, help: f.help, placeholder: f.placeholder, required: f.required,
          input: f.input, options: f.options.slice(), maxLength: f.maxLength,
          target: publicTarget(f.target)
        };
      })
    };
  }

  /** JSON that is safe inside a <script> element of an HTML page. */
  function jsonForScript(value) {
    return JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  var api = {
    VERSION: VERSION,
    FENCE: FENCE,
    LIMITS: LIMITS,
    INPUTS: INPUTS,
    OPTION_INPUTS: OPTION_INPUTS,
    KIND_INPUTS: KIND_INPUTS,
    FIELD_TYPE_INPUTS: FIELD_TYPE_INPUTS,
    BUNDLE_TYPES: BUNDLE_TYPES,
    MIN_LENGTH: MIN_LENGTH,
    isSlaField: isSlaField,
    inputFits: inputFits,
    inputWrites: inputWrites,
    defaultMaxLength: defaultMaxLength,
    longestMaxLength: longestMaxLength,
    longestValue: longestValue,
    fitsInteger: fitsInteger,
    sameNumber: sameNumber,
    FORM_KEY_RE: FORM_KEY_RE,
    ENTITY_ID_RE: ENTITY_ID_RE,
    STAMP_RE: STAMP_RE,
    cleanDomain: cleanDomain,
    cleanPageUrl: cleanPageUrl,
    EMAIL_RE: EMAIL_RE,
    MESSAGES: MESSAGES,
    t: t,
    locale: locale,
    AUTO: AUTO,
    languageOf: languageOf,
    inLanguage: inLanguage,
    cleanText: cleanText,
    randomId: randomId,
    normalizeDefinition: normalizeDefinition,
    newDefinition: newDefinition,
    normalizeStore: normalizeStore,
    normalizeFormField: normalizeFormField,
    definitionForRevision: definitionForRevision,
    normalizePage: normalizePage,
    pagePlan: pagePlan,
    LABEL_TYPES: LABEL_TYPES,
    LABEL_NAME_RE: LABEL_NAME_RE,
    labelField: labelField,
    validateSubmission: validateSubmission,
    fieldErrorMessage: fieldErrorMessage,
    fieldByKey: fieldByKey,
    displayValue: displayValue,
    composeSummary: composeSummary,
    composeDescription: composeDescription,
    escapeMarkdown: escapeMarkdown,
    escapeMultiline: escapeMultiline,
    markdownValue: markdownValue,
    parseNumber: parseNumber,
    presetFits: presetFits,
    encodeEnvelope: encodeEnvelope,
    parseEnvelope: parseEnvelope,
    formatError: formatError,
    parseError: parseError,
    publicDefinition: publicDefinition,
    jsonForScript: jsonForScript,
    factory: factory
  };
  return api;
});
