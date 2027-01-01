# Deprem Takip

Türkiye ve çevresindeki depremleri haritada gösteren, kendi arşivini kendisi güncelleyen bir web uygulaması.

**Canlı site:** https://ardammutlu.github.io/deprem-takip/

## Özellikler

- Son 24 saat, 7 gün, 30 gün ya da arşivden seçilen bir ayın haritası
- Büyüklüğe ve ile göre filtreleme; il seçilince harita o ile ve oradaki depremlere yaklaşır; filtreler adres çubuğunda tutulur, yani bağlantı paylaşılabilir (`?donem=30g&min=4&il=İzmir`)
- İlçe ya da yer adıyla arama (`?ara=Sındırgı`); büyük harf ve Türkçe karakter farkı gözetilmez
- Haritadaki bilgi kutusunda depremin en yakın il merkezine uzaklığı ve yönü ("Van il merkezinin 35 km kuzeydoğusunda")
- Tek bir depreme bağlantı: haritadaki bilgi kutusunda "Bağlantıyı kopyala"; açan kişi haritayı o depreme yaklaşmış görür
- Haritanın lejantında her büyüklük aralığındaki deprem sayısı
- Son 24 saatin depremlerinde saatin yanında ne kadar önce olduğu ("25 dakika önce"); sayfa açık kaldıkça güncellenir
- Listeyi zamana, büyüklüğe ya da derinliğe göre (en sığ, en derin) sıralama
- Günlük grafikte bir güne tıklayınca harita ve liste o günü gösterir (`?donem=2026-12&gun=2026-12-25`)
- Günlük deprem sayısı ve en çok deprem kaydedilen iller; ilin adına tıklayınca yalnızca o il gösterilir, yeniden tıklayınca bütün bölgeye dönülür
- Sayfa açıkken iki dakikada bir yenilenen canlı akış; arşiv güncellenince açık sayfa onu da alır; son 24 saatte 4 ve üzeri deprem olduysa üstte uyarı bandı
- Son 30 günün 4 ve üzeri depremleri için [Atom beslemesi](https://ardammutlu.github.io/deprem-takip/data/buyuk-depremler.xml); akış okuyucuyla izlenebilir, 6 saatte bir güncellenir
- Aylık CSV dosyaları halinde açık arşiv (`site/data/`); listede görünen depremler "CSV indir" ile, QGIS ya da geojson.io gibi harita araçları için "GeoJSON indir" ile de alınabilir

## Nasıl çalışıyor

```
AFAD ──┐
       ├─> python -m deprem ──> site/data/YYYY-AA.csv ──> GitHub Pages
EMSC ──┘   (6 saatte bir)                                      │
  └──────────── son 24 saat, doğrudan tarayıcıdan ─────────────┘
```

- **Yedekli kaynak.** Önce AFAD denenir; yanıt vermezse ya da boş dönerse EMSC kullanılır.
- **Düzeltmeler yansır.** Her çalışmada son 7 gün eklenmez, baştan yazılır. Böylece sonradan değişen büyüklükler güncellenir, geri çekilen kayıtlar silinir. Kaynağın artık sunmadığı günlere dokunulmaz: AFAD bazen yalnızca son birkaç günü verir, öncesi arşivde kalır.
- **Çift kayıt yok.** Canlı akıştaki bir deprem, arşivde 20 saniye ve 100 km yakınında bir kayıt varsa yeniden eklenmez.
- **Bağımlılık yok.** Toplayıcı yalnızca Python standart kütüphanesini, site ise düz JavaScript ve Leaflet kullanır.

## Çalıştırma

Python 3.11 veya üstü gerekir.

```bash
python3 -m deprem                      # son 7 günü yenile
python3 -m deprem --since 2026-01-01   # geçmişi indir
python3 -m deprem --since 2026-12-01T13:54:23 --until 2026-12-03T20:29:28   # arşivdeki bir boşluğu doldur (UTC)
python3 -m http.server -d site 8000    # http://localhost:8000
```

macOS'ta python.org kurulumu `CERTIFICATE_VERIFY_FAILED` hatası verirse sistemin kök sertifikalarını gösterin:

```bash
security find-certificate -a -p /System/Library/Keychains/SystemRootCertificates.keychain > ~/.macos-roots.pem
SSL_CERT_FILE=~/.macos-roots.pem python3 -m deprem
```

Testler:

```bash
python3 -m unittest
node --test tests/*.mjs
```

## Verinin sınırları

- AFAD servisi yalnızca yakın geçmişi sunduğu için eski ayların kaynağı EMSC'dir. Her kaydın kaynağı CSV'deki `source` sütununda yazar.
- EMSC kayıtlarında il bilgisi yoktur; en yakın il merkezine göre tahmin edilir ve "yakınları" diye gösterilir. İl merkezlerine uzak depremlerde EMSC'nin bölge adı sitede Türkçeye çevrilir (`Aegean Sea` → Ege Denizi); arşiv CSV'sinde özgün adı durur.
- Canlı eşleştirme yaklaşıktır: birkaç saniye arayla olan iki artçı tek kayıt sayılabilir.
- Bu proje bir erken uyarı sistemi değildir. Resmî bilgi için [AFAD](https://deprem.afad.gov.tr) duyurularını izleyin.

Deprem verisi AFAD ve EMSC'ye, harita OpenStreetMap katkıcılarına aittir.
