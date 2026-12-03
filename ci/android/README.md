# Aryel Android önizleme

Android kanalı [channel.json](https://aryel-browser.vercel.app/android/channel.json) adresinde yayımlanır. 0.1.0, 0.1.1 ve 0.1.2, Android 8 ve üzeri için `app.aryel.browser` paketini kullanır. Sürüm kodları sırasıyla 1, 2 ve 3’tür.

Yeni bir APK’yı yayımlamadan önce mevcut sürümün APK’sını ve kanal dosyasını indir. Android SDK Build Tools dizinini ve yeni imzalı APK’yı denetleyiciye ver.

```sh
python3 ci/android/verify_channel.py channel.json Aryel-current.apk \
  --build-tools "$ANDROID_HOME/build-tools/35.0.0" --candidate Aryel-candidate.apk
```

Denetleyici APK imzasını doğrular. Güncelleme aynı paket kimliğini ve yayın sertifikasını kullanmalı, Android 8 desteğini korumalı ve yayımdakinden büyük bir `versionCode` taşımalıdır. Kanalı güncellemeden önce test cihazında `adb install -r` ile önceki sürümün üzerine kurulumu ve verilerin geri geldiğini kontrol et.

Android 15 iş akışı, temiz bir emülatörde 0.1.0 ile bir HTTPS sekmesi ve yer imi oluşturur. Kanalın sürümünü veriyi silmeden üzerine kurar, sekmenin açıldığını ve yer iminin listede kaldığını denetler. Ardından ana sayfa, HTTPS gezinmesi ve Dinamik Ada kontrollerini telefon ve tablet ekran boyutlarında dener. Ekran görüntüleri ve son görünüm hiyerarşileri iş akışı çıktısında saklanır. Canlı YouTube, korumalı oynatıcılar ve gerçek otomatik şifre doldurma bu testin kapsamı dışındadır.
