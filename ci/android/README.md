# Aryel Android önizleme

Android kanalı [channel.json](https://aryel-browser.vercel.app/android/channel.json) adresinde yayımlanır. Mevcut APK, Android 8 ve üzeri için `app.aryel.browser` paketini ve `versionCode=1` değerini kullanır.

Yeni bir APK’yı yayımlamadan önce mevcut sürümün APK’sını ve kanal dosyasını indir. Android SDK Build Tools dizinini ve yeni imzalı APK’yı denetleyiciye ver.

```sh
python3 ci/android/verify_channel.py channel.json Aryel-Android-0.1.0.apk \
  --build-tools "$ANDROID_HOME/build-tools/35.0.0" --candidate Aryel-candidate.apk
```

Denetleyici APK imzasını doğrular. Güncelleme aynı paket kimliğini ve yayın sertifikasını kullanmalı, Android 8 desteğini korumalı ve yayımdakinden büyük bir `versionCode` taşımalıdır. Kanalı güncellemeden önce test cihazında `adb install -r` ile önceki sürümün üzerine kurulumu ve verilerin geri geldiğini kontrol et.

Android 15 iş akışı aynı APK’yı telefon ve tablet ekran boyutlarında açar. Dinamik Ada kontrollerini, boşta küçülmeyi ve ilgili panelleri denetler. Ekran görüntüleri ve son görünüm hiyerarşileri iş akışı çıktısında saklanır. Örnek HTTPS sayfası telefon denetiminde ayrıca denenir. Canlı YouTube, korumalı oynatıcılar ve gerçek otomatik şifre doldurma bu testin kapsamı dışındadır.
