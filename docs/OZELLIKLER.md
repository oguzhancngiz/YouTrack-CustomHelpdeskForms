# Custom Helpdesk Forms – özellik listesi

Sürüm 1.6.11. Girdi türleri, eşleşmeler ve sınırlar koddan alındı (`form-core.js`). Uygulamanın arayüzü İngilizcedir; düğme ve menü adları bu yüzden İngilizce yazıldı.

## Form alanları (13 girdi türü)

| Girdi türü | Kaydedilebileceği yerler |
| --- | --- |
| Single-line text | Kaydın başlığı, açıklaması, açıklamada bir satır, string veya text alanı |
| Multi-line text | Kaydın açıklaması, açıklamada bir satır, text alanı |
| Email address | Talebi gönderen (reporter), başlık, açıklamada bir satır, string alanı |
| Phone number | Başlık, açıklamada bir satır, string alanı |
| Web address | Başlık, açıklamada bir satır, string alanı |
| Number | Başlık, açıklamada bir satır, float alanı |
| Whole number | Başlık, açıklamada bir satır, integer veya float alanı |
| Date | Başlık, açıklamada bir satır, date alanı |
| Date and time | Açıklamada bir satır, date and time alanı |
| Dropdown list | Başlık, açıklamada bir satır, string alanı, tek değerli enum, owned field, version veya build alanı |
| Radio buttons | Dropdown list ile aynı |
| Checkboxes (several choices) | Açıklamada bir satır, çok değerli enum, owned field, version veya build alanı |
| Single checkbox (yes/no) | Açıklamada bir satır, bir etiket (tag) |

Düzenleyici yalnız kaydedilebilecek eşleşmeleri sunar. Formdaki bir liste proje alanının değerleriyle uyuşmuyorsa bunu yazar.

Her alanda:

- **Label:** formu dolduran kişinin göreceği yazı. İstediğiniz dilde, en çok 120 karakter.
- **Required:** yanıt zorunlu mu. Kural her talebi YouTrack'te yeniden denetler; eksik varsa kayıt oluşmaz ve mesaj eksik alanları adıyla sayar.
- **Saved to:** yanıtın kaydedileceği yer.
- **Yardım metni ve placeholder:** isteğe bağlı.

## Formu hazırlama

- Alanları sürükleyerek veya oklarla sıralama, kaldırılan alanı tek tıkla geri alma.
- Her değişiklikte yenilenen canlı önizleme.
- **Kaydedilmemiş değişiklikler:** Düzenleyiciden uygulama içinde çıkarken "Kaydet / Kaydetmeden çık / Düzenlemeye devam et" sorulur. YouTrack menüsüne, geri tuşuna basılır ya da sekme kapanırsa değişiklikler bu tarayıcıda saklanır ve forma dönüldüğünde geri getirmek önerilir.
- Dosya ekleme: en çok 10 dosya, her biri 10 MB. Dosya zorunlu yapılamaz, çünkü YouTrack dosyaları kayıt oluştuktan sonra ekler.
- **Values every ticket gets:** her kayda aynı proje alanı değerleri ve etiketler. Müşteri bunları görmez.
- **Language:** "YouTrack language of the viewer" (kendiliğinden uyar), English, Deutsch, Türkçe. Yalnız formun kendi eklediği metinleri etkiler, örneğin hata mesajlarını.

## Yayınlama

- **Direct link:** YouTrack hesabı gerektirmez. Form değişse de adres aynı kalır.
  - **Only my labels:** sayfada yalnız yazdığınız etiketler görünür.
  - YouTrack'in adlarıyla birlikte: etiketleriniz YouTrack'in alan adlarının üstünde durur.
- **Web sitesi:** sayfanıza yapıştıracağınız kod ya da indirilebilir tam bir sayfa. Kod, formun tamamını içerir; başka sunucudan dosya almaz. Zorunlu alanlar dolana kadar **Send** soluk görünür; erken basılırsa her alanın altında neyin eksik olduğu yazar.
- **Giriş yapmış kişiler:** YouTrack'e giriş yapmış biri bağlantıyı açınca YouTrack e-posta kutusunu göstermez, o kişiyi raporlayan yapar; bunu YouTrack'in sayfası kendisi yapar, online formun hiçbir ayarı değiştirmez. Giriş yapmamış ziyaretçiler kutuyu görür; sayfayı onların gözüyle görmek için bağlantıyı gizli pencerede açın. Etiketiniz kutunun üstünde duruyorsa altına "Giriş yaptıysanız sorulmaz." notu eklenir.
- **Sayfayı yenileyince:** oluşturucu, açık olan formda (düzenleme ya da paylaşım sayfası) kalır.
- **Online Forms:** yayımlanan her form, projenin **Channels → Online Forms** listesinde de görünür (YouTrack'in kendi formlarının yanında). Değişiklikleri yalnız uygulamadan yapın.
- **CAPTCHA:** link ve web sitesi için, isteğe bağlı. YouTrack'te Google reCAPTCHA anahtarları gerekir.

## Formları yönetme

- **Kayıtta yalnız formun alanları:** Form listesinin altındaki **Show only the fields of each form** ile projeye "Form" adında bir liste alanı eklenir. Her talep geldiği formun adını bu alana yazar; formların doldurduğu proje alanları yalnız o formlardan gelen kayıtlarda (ve formsuz kayıtlarda) görünür. Zorunlu alanlar, kendi koşulu olan alanlar ve hiçbir formun doldurmadığı alanlar değişmez.

- **Kaydedilmemiş değişiklikler:** düzenleyiciden kaydetmeden çıkarken "Save your changes?" sorulur. Sayfa kapanırsa değişiklikler tarayıcıda saklanır ve tekrar gelindiğinde geri yüklenmesi önerilir. Yanlışlıkla silinen alan **Undo** ile yerine döner.
- **Pause / Resume:** yeni talepleri geçici olarak durdurur.
- **Export backup / Import backup:** formları dosyaya yedekler, aynı ya da başka bir projeye alır.
- **Onarma düğmeleri:** silinen veya kapatılan online form, adı değişen ya da silinen proje alanı, YouTrack'in kendi düzenleyicisinin eklediği "Summary" ve "Description" kutuları.

## Veri kaybına karşı

- Talep ya her yanıtıyla kaydedilir ya da nedenini söyleyen bir mesajla geri çevrilir. Tek istisna: alan adına izin vermediğiniz bir web sitesinde form, YouTrack'in yanıtını okuyamaz; ziyaretçiye yalnız talebin gönderildiğini ve ulaştığının doğrulanamadığını söyler.
- Bir yanıtın yeri artık yoksa (alan silinmiş, değer kaldırılmış) yanıt kaydın açıklamasına yazılır.
- Web sitenizdeki eski kod, form değiştikten sonra da çalışır (son 30 görünüm saklanır). CAPTCHA'yı açarsanız kodu yeniden kopyalayıp yapıştırmanız gerekir.

## Sınırlar

| Ne | En çok |
| --- | --- |
| Projedeki form | 20 |
| Formdaki alan | 50 |
| Listedeki seçenek | 200 |
| Seçenek uzunluğu | 255 karakter |
| Uzun metin alanı | 20.000 karakter |
| Her kayda eklenen sabit değer / etiket | 20 / 10 |
| Web sitesi alan adı | 20 |

## Gerekenler

- YouTrack 2026.3 veya sonrası ve bir helpdesk projesi. YouTrack Cloud ve YouTrack Server'da denendi.
- **Update Project** izni. Yalnız kendi etiketlerinizi gösteren bir form yayınlamak için ayrıca **Read Issue Private Fields** izni.
