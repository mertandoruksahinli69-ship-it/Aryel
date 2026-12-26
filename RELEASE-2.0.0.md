# Aryel 2.0.0 masaüstü sürüm adayı

- Electron 45.8.2 ve Chromium 156.0.8078.159
- Açık ve koyu yeni sekme, kısayol ekleme, şehir seçimi, dünya saatleri, 25 dakikalık odak sayacı ve görev listesi. Fotoğraflar ve hazır programlar Araçlar menüsünde.
- Profil simgesinden geçiş ve profil yönetimi. Profiller farklı oturumlar kullanır. Aynı işletim sistemi hesabındaki profiller erişim kilidi sağlamaz.
- İndirmeler panelinde satır başına bir adresle 10 dosyaya kadar toplu indirme. Farklı Kaydet istekleri sıra ile açılır.
- Ek reklam ve ölçüm kuralları. Site uyumluluğu için Eklentiler panelinden koruma geçici olarak kapatılabilir.
- ChatGPT ana sayfasında kapalı yan panel için ek denetim. Giriş yapılmış canlı arayüzün tüm varyantları doğrulanmadı.

Şehir seçildiğinde Open-Meteo'ya şehrin merkez koordinatları iletilir. Veri kaynağı [Open-Meteo](https://open-meteo.com/), CC BY 4.0. Başlangıç sayfası simgeleri yerel paketlenir. Wikipedia simgesi en.wikipedia.org/static/apple-touch/wikipedia.png adresinden, Reddit, YouTube, Google ve DuckDuckGo site simgeleri Google S2 favicon servisinden alınmıştır.

## Doğrulama

Node 24 ile `npm ci`, `npm test`, `npm run test:desktop`, `node test/chatgpt-sidebar.desktop.cjs` ve `node test/download-consent.desktop.cjs` çalıştırın. Masaüstü testleri geçici profiller kullanır. Test puanları ağ koşulları ve test listelerine bağlıdır.

[Gece görünümü](docs/2.0/Aryel-dark.png) · [Gündüz görünümü](docs/2.0/Aryel-light.png)

Canlı reklam testleri için `node test/live-adblock.cjs` komutunu kullanın. Bu testler üçüncü taraflara ağ istekleri gönderir ve çevrimdışı test paketine dahil edilmemiştir.
