# Aryel

Aryel, Windows 11 x64, macOS 13 ve üzeri Apple Silicon, ayrıca Debian ve Ubuntu tabanlı Linux x64 ve ARM64 için Türkçe arayüzlü bir masaüstü tarayıcısıdır.

## Mimari

- Chromium ve V8, Electron üzerinden paketlenir. Aynı tarayıcı kodu Linux masaüstü testlerinde çalıştırılabilir. WebView2 daha küçük bir paket ve sistem tarafından güncellenen bir motor sağlardı. Gömülü motor ise sabitlenmiş bir sürümle tekrar üretilebilir paketleme ve ortamlar arası uygulama testi sağlar.
- Güvenilir arayüz `aryel://chrome` altında dar bir IPC arayüzü kullanır. Siteler ayrı, sandbox etkin `WebContentsView` örneklerinde açılır. Site görünümlerinde Node.js, uygulama köprüsü ve gömülü webview erişimi kapalıdır.
- Normal profillerin Chromium verisi ve uygulama durumu ayrı dizinlerde bulunur. Windows’ta uygulama verisi varsayılan olarak `%LOCALAPPDATA%\Aryel` içine yazılır. Gizli pencereler kalıcı olmayan Chromium oturumu kullanır. Kullanıcının kaydettiği dosyalar seçilen klasörde kalır.
- Uygulama durumu atomik olarak yenilenen JSON dosyalarıyla saklanır. Bozuk dosya için bir önceki sürümden kurtarma denenir. Oturum açılışında seçili sekme yüklenir. Diğer sekmeler seçildiğinde başlatılır.
- NSIS dış sarmalayıcısı GUI alt sistemini ve kullanıcı izinlerini kullanır. Windows x64 Chromium bileşenlerini çalıştırma sırasında her başlatmaya özgü geçici klasöre çıkarır. Paket, gerekli motor dosyalarını ve lisans bildirimlerini içerir. Uygulama arşivinde Electron ASAR bütünlük doğrulaması etkindir.

## Özellikler

- Sekme oluşturma, taşıma, çoğaltma, sabitleme, kapatma ve geri açma. Oturum geri yükleme, geri/ileri, durdurma, yenileme, tam ekran, yakınlaştırma ve sayfada arama.
- Adres çubuğunda yerel sekme, yer imi ve geçmiş önerileri. Adres çubuğu, yeni sekme ve ayarlardan seçilebilen beş arama motoru.
- Klasörlü yer imleri, Netscape HTML içe ve dışa aktarma, tarih ve arama filtreli geçmiş.
- Yer imi çubuğundaki klasör ve taşma menülerinde ok tuşlarıyla gezinme. Sağ tık menüsünden görseli panoya kopyalama, bağlantıyı arka planda açma ve sayfa adresini kopyalama.
- İndirme ilerlemesi, duraklatma, sürdürme, iptal, dosya ve klasör açma.
- Profil yönetimi, ayrı gizli oturumlar, kayıtlı site izinleri, site verilerini temizleme ve isteğe bağlı alan adı tabanlı reklam engelleme.
- Açık, koyu ve sistem temaları. Azaltılmış hareket tercihi, yükleme göstergesi ve hata ekranları.
- Şeffaf görünüm Windows 11 22H2 ve üzerindeki masaüstü akriliğini kullanır. Windows’ta Saydamlık efektleri açık olmalıdır. Çelik cam, Buzlu cam, Akrilik, Claymorphism, Sisli mavi, Siyah / beyaz ve Kâğıt görünümleri de seçilebilir.
- İlk açılışta görünüm, aktarım ve varsayılan tarayıcı ayarları. Yeni sekmede sık ziyaret edilen sekiz alan adı, yer imleri, dünya saati, odak sayacı ve profil bazında görev listesi.
- Hazır Programlar bölümünde dokuz web uygulaması, kategori filtreleri, arama ve profil bazında favoriler.
- Firefox, Opera ve Opera GX için otomatik profil keşfi, sıralı yer imi klasörleri, geçmiş, desteklenen site simgeleri ve tercihler. Açık Firefox sekmeleri yer imi klasörüne kaydedilebilir. Yer imi çubuğuna sığmayan öğeler aşağı ok menüsünde görünür. Chrome profili de içe aktarılabilir.
- Uyumlu Chromium eklentilerini klasör, ZIP veya Firefox XPI dosyasından yükleme, etkinleştirme ve kaldırma. Resmî Chrome Web Store ve Firefox Eklentileri sayfalarına bağlantılar.
- Windows’ta adres çubuğundaki raptiyeyle siteyi kendi simgesiyle ayrı pencerede aç. Görev çubuğundaki site simgesine sağ tıklayarak pencereyi sabitleyebilirsin. Aryel bunun için Başlat menüsünde de bir site kısayolu oluşturur.
- Aryel menüsündeki Fixler bölümünden tam ekran ve tıklama alanı onarımlarını çalıştır.
- HTML, HTM, AVIF ve PDF dosyaları Aryel ile açılabilir. Varsayılan tarayıcı düğmesi HTTP, HTTPS ve bu dosya türleri için Windows’un varsayılan uygulama ekranını açar.
- Ayarlar → Gizlilik altında Aryel Verilerini Sil işlemi, kullanıcı onayından sonra seçilen profil kapsamındaki tarayıcı verilerini ve şifre kasalarını siler.
- Etkin sekmedeki görünür, aynı kaynağa gönderilen güvenli POST giriş formlarında uygun bir hesap otomatik doldurulur. Şifre kaydetme ve güncelleme onay ister. İki özellik Ayarlar → Gizlilik bölümünden ayrı ayrı yönetilir. Adres çubuğundaki anahtar, o siteye ait kayıtları açar.
- Firefox’ta `about:logins` sayfasından girişleri dışa aktar. Aryel’de Ayarlar → Veri aktarımı bölümünden birden fazla CSV’yi veya CSV klasörünü seçebilirsin. Aryel geçerli kayıtları otomatik olarak kasaya ekler ve yinelenen kayıtları atlar. HTTP kimlik doğrulaması, güvensiz HTTP adresleri ve farklı kaynağa gönderilen formlar için aktarılan kayıtlar elle kullanılabilir.
- Açık, koyu ve sistem teması tercihi, odaktaki Aryel penceresinden web sayfalarının `prefers-color-scheme` sorgusuna iletilir.
- Belgeler altındaki .aryel klasöründe profil başına şifre kasası. Kasa Windows, macOS veya Linux masaüstünün güvenli anahtar deposunu kullanır. Linux’ta GNOME Keyring veya uyumlu bir KWallet oturumu gerekir.
- Normal profilde Chromium’un kalıcı Google çerezleri diske yazılır. Gizli pencere kendi geçici çerez deposunu kullanır.

## Derleme ve doğrulama

Geliştirme için Node.js 24 ve npm kullanılır. Dağıtım dosyasını kullanmak için bunlar gerekmez.

```sh
npm ci
npm test
npm run test:desktop
npm run dist
```

Masaüstü testi bir grafik oturumu kullanır. Linux’ta gerçek klavye kısayollarını doğrulamak için Python 3, X11, XTest ve bir pencere yöneticisi gerekir. Test yerel HTTP/TLS sunucuları ve bir genel HTTPS sayfası kullanır. `npm run dist`, taşınabilir `release/Aryel.exe` dosyasını üretir. Inno Setup yükleyicisi için aşağıdaki adımları kullan.

## Bilinen sınırlar

- Yerleşik motorun güncellenmesi yeni Aryel sürümünü gerektirir. Güncel resmî Electron yamasıyla derleyip masaüstü ve paket testlerini yeniden çalıştır. Dağıtımda SHA-256 özeti yayımlanır. Bu yapı Authenticode imzası taşımaz.
- Electron, Chromium eklenti API’lerinin bir bölümünü destekler. Firefox’a özgü API’ler gerektiren XPI’larda uyumluluk sınırlıdır. Mağaza sayfaları açılabilir. Doğrudan mağaza kurulumu ve paketli CRX kurulumları bu sürümün kapsamı dışındadır.
- Kaynak tarayıcılardaki oturumlar için Aryel’de yeniden giriş gerekir. Profil aktarımı mevcut oturum çerezlerini veya diğer tarayıcıların şifreli hesap depolarını okumaz.
- Reklam engelleme basit bir alan adı listesi kullanır. Eşitleme, uzak arama önerisi ve bazı ticari DRM eklentileri bu sürümün kapsamı dışındadır. HTTP Basic ve entegre kimlik doğrulaması istemleri iptal edilir.
- Windows paket denetimi PE başlıklarını, ikon ve sürüm kaynaklarını ve gömülü paket içeriğini doğrular. Bu çalışma ortamındaki işlevsel testler Linux’ta çalışır.

Firefox’un şifre üretme, CSV sütun eşleme, form denetimi ve hesap seçme kodundan uyarlanan dosyalar [MPL 2.0](src/MPL-2.0.txt) kapsamındadır. Chromium’a ait lisans bildirimi [Chromium-LICENSE.txt](src/Chromium-LICENSE.txt) dosyasındadır.

## 1.6.3 kurulumu ve güncelleme

Windows yükleyicisi Aryel’i `%LOCALAPPDATA%\Programs\Aryel` klasörüne kurar ve Başlat menüsüne kısayol ekler. Linux’ta işlemcine uygun `.deb` dosyasını paket yöneticisiyle kur. macOS’ta arşivi açıp `Aryel.app` dosyasını Uygulamalar klasörüne taşı. macOS paketi ad hoc imzalıdır ve Apple noter onayı yoktur.

Ayarlar → Hakkında bölümündeki kararlı kanal GitHub sürümünü denetler. Aryel Windows’ta indireceği yükleyicinin SHA-256 özetini doğrular. macOS ve Linux’ta güncellemeyi indirme sayfasından kurabilirsin.

Windows paketini hazırlamak için `npm run dist:win-dir` ve ardından `node scripts/compress-installer.cjs` çalıştır. İkinci komutun yazdığı `/DPayloadBytes` değerini `ISCC.exe` çağrısına ekle. `/DAppVersion=1.6.3` ile `installer/Aryel.iss` derlendiğinde yükleyici `release` klasörüne yazılır.

Linux paketi için `npm run dist:linux-dir -- --x64` veya `npm run dist:linux-dir -- --arm64` çalıştır. Ardından `npm run dist:linux -- release/linux-unpacked x64 release` veya `npm run dist:linux -- release/linux-arm64-unpacked arm64 release` komutuyla `.deb` üret.

macOS ARM64 paketini oluşturmak için Electron 45.4.1 darwin-arm64 ZIP dosyasını resmî Electron sürümünden indir ve özetini kontrol et. Linux derlemesindeki taşınabilir uygulama arşivini kullanarak `npm run dist:mac -- electron-v45.4.1-darwin-arm64.zip release/linux-unpacked/resources/app.asar release` çalıştır. Linux üzerinde derlerken son argüman olarak `rcodesign` çalıştırılabilir dosyasının yolunu ekle.

Araçlar’daki doğa fotoğraflarını Unsplash’ta yayımlayan fotoğrafçılar [Adam Kool](https://images.unsplash.com/photo-1426604966848-d7adac402bff), [Intricate Explorer](https://unsplash.com/photos/5dz5OicoGPw) ve [Ryan Milrad](https://unsplash.com/photos/wFQQP1L3Hks).
