# Aryel Android önizleme

Android kanalı [channel.json](https://aryel-browser.vercel.app/android/channel.json) adresinde yayımlanır. 0.1.0 ve 0.1.1, Android 8 ve üzeri için `app.aryel.browser` paketini kullanır. Sürüm kodları sırasıyla 1 ve 2’dir.

Yeni bir APK’yı yayımlamadan önce mevcut sürümün APK’sını ve kanal dosyasını indir. Android SDK Build Tools dizinini ve yeni imzalı APK’yı denetleyiciye ver.

```sh
python3 ci/android/verify_channel.py channel.json Aryel-Android-0.1.0.apk \
  --build-tools "$ANDROID_HOME/build-tools/35.0.0" --candidate Aryel-candidate.apk
```

Denetleyici APK imzasını doğrular. Güncelleme aynı paket kimliğini ve yayın sertifikasını kullanmalı, Android 8 desteğini korumalı ve yayımdakinden büyük bir `versionCode` taşımalıdır. Kanalı güncellemeden önce test cihazında `adb install -r` ile önceki sürümün üzerine kurulumu ve verilerin geri geldiğini kontrol et.

Android 15 iş akışı 0.1.0’ın üzerine iş akışı başında kanalda bulunan sürümün kurulabildiğini denetler. Ardından ana sayfa, HTTPS gezinmesi ve Dinamik Ada kontrollerini telefon ve tablet ekran boyutlarında dener. Ekran görüntüleri ve son görünüm hiyerarşileri iş akışı çıktısında saklanır. Canlı YouTube, korumalı oynatıcılar ve gerçek otomatik şifre doldurma bu testin kapsamı dışındadır.
