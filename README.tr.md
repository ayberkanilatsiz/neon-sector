<h1 align="center">Neon Sector</h1>

<p align="center"><b>Sınırdan ayrıl. Çizgiyi kapat. Sektörü al.</b><br>
Tarayıcıda çalışan, bir ila dört pilotluk hızlı bir bölge kapma oyunu.</p>

<h3 align="center"><a href="https://neonsector.monkeysteam.com">▶ Tarayıcında hemen oyna</a></h3>

<p align="center"><a href="README.md">English</a> · <b>Türkçe</b></p>

<p align="center">
<a href="LICENSE"><img alt="Lisans: MIT" src="https://img.shields.io/badge/lisans-MIT-ffb13b"></a>
<img alt="three.js ile yapıldı" src="https://img.shields.io/badge/three.js-WebGPU%20%2B%20WebGL%202-2f7ff0">
<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-7.1-3178c6">
<img alt="Oyuncu: 1-4" src="https://img.shields.io/badge/oyuncu-1–4-e83cff">
<a href="#katkıda-bulunma"><img alt="PR'lara açık" src="https://img.shields.io/badge/PR-bekliyoruz-3fb950"></a>
</p>

![Açılış ekranı: hangar pistinin üstünde Interceptor, altında süren bir maç](docs/hero.jpg)

Gemin sınırda güvende, başka her yerde açıkta. Dışarı çık, düşman bölgesinde plazmadan bir çizgi çek ve sınıra geri dön: muhafızdan ayırdığın her yer senin olur.
Çizgine senden önce bir şey değerse üzerinde sana doğru bir kıvılcım koşmaya başlar. O yetişmeden çizgiyi kapat.

Neon Sector, *Volfied* (1989) oyununun kurallarına bir saygı duruşu. Evreni, gemileri, muhafızları, sesleri ve kodu ise özgün.

**Geliştirmesi tamamen yapay zekâ ile yapıldı.** Kodu, 3B modelleri, shader'ları, ses efektlerini ve müziği bir insanın yönlendirmesiyle yapay zekâ hazırladı.

## Öne çıkanlar

- **Küçük kesik güvenli, büyük kesik kazançlı.** Sınırdan her ayrıldığında ne kadar ileri gideceğine sen karar verirsin.
- **Beş sektör, beş muhafız.** Uzay istasyonu, bulutsu, asteroit kuşağı, güneş fırtınası ve kara delik. Her birinin muhafızı ve saldırıları farklı.
- **Üç zorluk düzeyi.** Her sektörde Easy'de bir, Medium'da iki, Hard'da üç muhafız var. Birini diğerlerinden ayırırsan anında yok olur.
- **Çevrimiçi co-op ve versus.** İki ila dört pilot, dört harfli oda kodu veya davet bağlantısı. Üyelik yok.
- **Adil ağ altyapısı.** Maçı saniyede 60 adımla sunucu yürütür ve oyunculardan yalnızca girdi kabul eder. Kendi gemin anında tepki verir, bağlantısı kopanın yeri 12 saniye saklanır.
- **WebGPU'nun sınırlarını zorlayan grafikler.** Ekran kartında 250.000'e kadar parçacık, ışık parlaması, yumuşak gölgeler ve canlı bir altıgen zemin. WebGPU olmayan tarayıcılarda WebGL 2 devreye girer.
- **Koddan ve tek bir yazı tipinden başka indirilen bir şey yok.** Modeller, kaplamalar, efektler ve müzik oyun açılırken üretilir.
- **Klavye, oyun kolu ve dokunmatik.**

<table>
<tr>
<td width="74%"><img src="docs/hud.jpg" alt="Orbital Station: sektörün yarısı alınmış, Sentinel açık çizgiye ateş ediyor"></td>
<td width="26%"><img src="docs/phone.jpg" alt="Solar Storm sektörü telefon düzeninde, dokunmatik kontrollerle"></td>
</tr>
</table>

## Hızlı başlangıç

[Node.js](https://nodejs.org) 20 veya üstü gerekli.

```sh
npm install
npm run dev
```

Tarayıcıda <http://localhost:3000> adresini aç. İlk açılış, tarayıcı shader'ları derlediği için birkaç saniye daha uzun sürer.

| Komut | Ne yapar |
| --- | --- |
| `npm run dev` | Sunucuyu ve oyunu açar, oyunu canlı yeniler |
| `npm run build` | Tipleri denetler, siteyi ve sunucuyu `dist/` klasörüne derler |
| `npm start` | Derlenen oyunu çalıştırır |
| `npm test` | Kural, ağ ve otomatik kalite testlerini çalıştırır |

Başka bir port için `PORT` değişkenini ayarla. WebGL 2'yi zorlamak için adresin sonuna `?webgl` ekle.

**Arkadaşlarla oynamak.** Sunucuyu bir bilgisayar çalıştırır, diğerleri ekrana yazdığı `http://192.168.…` adresini açar. Tarayıcılar WebGPU'ya yalnızca `localhost` ve HTTPS üzerinde izin verir. Bu yüzden düz adresten girenler aynı oyunu WebGL 2 ile oynar. Herkes WebGPU kullansın istersen sunucuyu HTTPS arkasına koy.

## Nasıl oynanır

Oyunun arayüzü İngilizce.

| | Klavye | Oyun kolu | Dokunmatik |
| --- | --- | --- | --- |
| Hareket | Ok tuşları veya `WASD` | Çubuk veya yön tuşları | Sol başparmak |
| Kes | `Space`, `Shift`, `J` veya `Enter` basılı tut | `A`, `RB` veya `RT` | **CUT** |
| Duraklat | `Esc` veya `P` | Start | Duraklat simgesi |
| İstatistikler | `F3` | | |

- Sınırdan ayrılmak için **kes** tuşunu basılı tut, bölgeyi almak için çizgiyi sağlam zeminde kapat.
- Sınır seni yalnızca kalkanın bitene kadar korur: 55 saniye. Çizgi çekerken aldığın her darbe bir gemiye mal olur.
- Küçük düşmanları aldığın bölgenin içine hapsedersen yok olurlar, kapsülleri hapsedersen toplarsın.
- Sektörün % 75–80'ini alınca kalan muhafızlar yok olur ve sıradaki sektöre geçersin.

**Co-op** modunda bölge ortaktır. Gemisi biten pilot sonraki sektörde bir gemiyle geri döner.
**Versus** üç dakika ya da alanın % 88'i alınana kadar sürer. En çok bölgesi olan kazanır. Rakibi çevrelersen yok olur, açık çizgisine değersen çizgisi tutuşur.

### Zorluk

Açılış ekranından seçilir. Çevrimiçi maçta zorluğu odayı kuran belirler, lobide herkes görür.

| | Muhafız | Aynı anda saldıran | Ayrıca |
| --- | :---: | :---: | --- |
| **Easy** | 1 | 1 | |
| **Medium** | 2 | 1 | % 6 daha hızlı, takviye daha erken gelir |
| **Hard** | 3 | 2 | % 14 daha hızlı, bir küçük düşman fazla, takviye daha da erken |

- Ek muhafızlar daha küçüktür ve ilk sektörden sonra hep daha önce karşılaştıklarından gelir. Biri saldırırken sırası gelmeyenler bekler.
- Hiçbir muhafızın ulaşamadığı yer senindir. Çizgin muhafızların arasından geçerse büyük parça düşmanda kalır, küçük parçadaki muhafız yok olur ve 10.000 puan kazandırır.
- En iyi skor ve açılan sektörler her zorluk için ayrı tutulur.

![Hard zorlukta Asteroid Field: Abyss, Colossus ve Sentinel bir tarafa sıkışmış, gemi çizgi çekiyor](docs/hard.jpg)

### Kapsüller

| Kapsül | Etkisi |
| --- | --- |
| Overdrive | 12 saniye daha yüksek hız |
| Shield | Kalkanı doldurur |
| Stasis | Muhafızları, küçük düşmanları ve atışlarını 5 saniye dondurur |
| Lance | Gemin 10 saniye ateş eder |
| Nova | Küçük düşmanları ve gelen atışları yok eder |
| Extra Ship | Bir gemi daha |

### Pilotlar

Dördü de aynı şekilde uçar, beğendiğini seç.

| <img src="docs/pilots/interceptor.jpg" alt="" width="200"> | <img src="docs/pilots/phantom.jpg" alt="" width="200"> | <img src="docs/pilots/viper.jpg" alt="" width="200"> | <img src="docs/pilots/titan.jpg" alt="" width="200"> |
| :---: | :---: | :---: | :---: |
| **Interceptor** | **Phantom** | **Viper** | **Titan** |

### Muhafızlar

| | Muhafız | Sektör | Nelere dikkat etmeli |
| :---: | --- | --- | --- |
| <img src="docs/guardians/sentinel.jpg" alt="" width="150"> | **The Sentinel** | Orbital Station | Nişanlı atışlar, ardından alanı süpüren bir lazer |
| <img src="docs/guardians/abyss.jpg" alt="" width="150"> | **The Abyss** | Nebula | Yaklaşınca savrulan dokunaçlar ve halka hâlinde yayılan küreler |
| <img src="docs/guardians/colossus.jpg" alt="" width="150"> | **The Colossus** | Asteroid Field | Omuz topları ve sınırdan ayrılana doğru hücum |
| <img src="docs/guardians/serpent.jpg" alt="" width="150"> | **The Serpent** | Solar Storm | Alev nefesi ve değdiği her çizgiyi yakan uzun bir gövde |
| <img src="docs/guardians/overlord.jpg" alt="" width="150"> | **The Overlord** | Black Hole | Üç ayrı biçim, dronlar ve genişleyen bir halka |

![Nebula sektörü: alanın üçte biri alınmış, kalanını Abyss koruyor](docs/nebula.jpg)

## Simülasyon

Bütün kurallar [`shared`](shared) klasöründedir ve çizimden habersizdir. Tarayıcı, sunucu ve testler aynı kodu çalıştırır.

**Alan.** Sektör 168 × 96 hücrelik bir ızgaradır, dış halkanın içindeki 15.604 hücre alınabilir. Gemiler hücreden hücreye gider ve yalnızca hücre merkezinde döner. Bu yüzden çizgi her kare hızında aynı çıkar. Muhafızlar, küçük düşmanlar ve atışlar ızgara üzerinde serbestçe hareket eder.

**Adım.** Dünya saniyede 60 sabit adımla ilerler. Her adımda önce gemiler, sonra muhafızlar, küçük düşmanlar, atışlar, kıvılcımlar ve kapsüller işlenir. Adımların arasındaki görüntü ara değerlemeyle doldurulur. Böylece 120 Hz ekranda görüntü akıcı olur, maç değişmez.

**Çizgiyi kapatmak.** Oyun, yaşayan her muhafızdan başlayarak açık alanı doldurur. Hiçbirinin ulaşamadığı yer senin olur. Muhafızlar ayrı parçalarda kalmışsa en büyük parça düşmanda kalır, diğer parçalardaki muhafızlar yok olur. Yani düşman bölgesi her zaman tek parçadır.

**Risk ve kazanç.** Gemi saniyede 27, kıvılcım 45 hücre ilerler. 20 hücre arkanda başlayan bir kıvılcım, sen 30 hücre daha gidince yetişir. Yani çizgine nereden değildiği ve sınıra ne kadar kaldığı belirleyicidir. Puan alandan daha hızlı büyür: % 1'lik kesik 120, % 10'luk kesik 3.000 puandır. Aldığın alan kalkanını da doldurur.

**Muhafızlar.** Alanları azaldıkça hızlanır ve küçülürler. Medium ve Hard'da sırayla saldırırlar.

**Aynı tohum, aynı maç.** Rastgele her seçim tek bir tohumlu üreteçten gelir. Tarayıcılar sinüs, kosinüs ve arktanjantı farklı yuvarlayabildiği için simülasyon kendi hesabını kullanır. Testler 35 ayrı mod, zorluk ve sektör birleşimini en çok 90'ar saniye, ikişer kez oynatır. İki maçın da tıpatıp aynı durumda bitmesi gerekir.

**Çevrimiçi.** Maçı sunucu yürütür ve saniyede 30 anlık görüntü yollar. Her biri ortalama 180–330 bayttır. Yaklaşık 2 KB tutan bölge haritası yalnızca değiştiğinde eklenir. Kendi gemin, sunucudaki hareket koduyla önceden hesaplanır ve henüz onaylanmamış girdiler yeniden oynatılarak düzeltilir. Diğer gemiler birkaç adım geriden gösterilir. Düşmanlar ise girdinin sunucuya varacağı ana ilerletilir. Yani ekranda kaçtığın şey, sunucunun denetlediği şeydir.

### Zorluk nasıl ölçüldü

Açılış ekranının arkasında oynayan otomatik pilot, ölçümde oyuncunun yerini tutar. Dikdörtgen kesikler planlar, en çok iki buçuk saniye ileriye bakar ve çizgisini bir şey kesecekse geri döner. Tablo, üç gemiyle her sektörü ne sıklıkla geçtiğini gösterir. Her hücre 48 maçtır, toplam 720 maç oynandı:

| Sektör | Easy | Medium | Hard |
| --- | :---: | :---: | :---: |
| 1. Orbital Station | % 94 | % 83 | % 63 |
| 2. Nebula | % 100 | % 81 | % 71 |
| 3. Asteroid Field | % 98 | % 98 | % 63 |
| 4. Solar Storm | % 85 | % 63 | % 40 |
| 5. Black Hole | % 56 | % 40 | % 17 |

Bu sayılar sektörleri ve zorlukları birbiriyle karşılaştırmak içindir, bir insanın ne kadar başarılı olacağını söylemez.
Bir adım, otomatik pilot dâhil, Apple M3 Max'te 20 mikrosaniyeden kısa sürer. Üç muhafızın maliyeti bir muhafızınkine yakındır.

## Kaputun altında

| Yol | İçerik |
| --- | --- |
| `shared` | Kurallar, muhafızlar, otomatik pilot ve ikili ağ biçimi |
| `server` | Express, Socket.IO, odalar ve sunucunun yürüttüğü maçlar |
| `client/src/gfx` | three.js sahnesi, kodla üretilen modeller, TSL shader'ları, compute parçacıkları, son işleme |
| `client/src/game` | Yerel ve çevrimiçi oturumlar, öngörü ve ara değerleme |
| `client/src/ui` | Menüler, oyun içi arayüz, dokunmatik kontroller ve `F3` paneli |
| `client/src/audio` | Sentezlenen efektler ve müzik |
| `tests` | Simülasyon, ağ ve otomatik kalite |

Kurcalamaya başlamak için iyi yerler: hızlar ve süreler [`shared/constants.ts`](shared/constants.ts), sektörler [`shared/levels.ts`](shared/levels.ts), zorluk [`shared/difficulty.ts`](shared/difficulty.ts), muhafız saldırıları [`shared/bosses.ts`](shared/bosses.ts).

- Parçacıklar ağdan hiç gönderilmez, her oyuncunun kendi bilgisayarında üretilir.
- Muhafızlar ortak bir ışık havuzu kullanır, tekrar eden parçaları tek çağrıda çizilir. Üç muhafız bu yüzden neredeyse bir muhafız kadar hızlı çalışır.
- Alınan zemin doğrudan simülasyonun ızgarasından çizilir. Yani ekranda gördüğün neyse sayılan da odur.
- **Auto** kalite önce çözünürlüğü, ancak ondan sonra kalite düzeyini düşürür.
- Safari, WebGPU bağlamı açılmadan önce ekrana boyanmış bir tuvali hiç göstermez. Bu yüzden tuvali sayfaya [`engine.ts`](client/src/gfx/engine.ts) kendisi ekler.

## Durum

Baştan sona oynanabilir: üç zorlukta, tek kişilik veya co-op beş sektör, ayrıca versus. Üyelik, eşleştirme ve çevrimiçi skor tablosu yok.
Mac'te Chrome'da ve Safari'nin motorunda, çevrimiçi iki oyuncuyla denendi. Firefox, gerçek telefonlar, oyun kolları ve dört kişilik maçlar henüz denenmedi. Medium ve Hard otomatik pilotla dengelendi, henüz çok sayıda insanla değil. Bildirimlerini bekliyoruz.

## Katkıda bulunma

Bütün pull request'lere açığız: hata düzeltmesi, denge ayarı, yeni muhafız, yeni sektör, çeviri, ne olursa.

1. Depoyu fork'la ve bir dal aç.
2. Değişikliğini yap, sonra `npm test` ve `npm run build` çalıştır.
3. Pull request aç ve neyin değiştiğini yaz. Değişiklik oyunda görünüyorsa ekran görüntüsü eklemen işimizi kolaylaştırır.

Kaplama, ses veya yazı tipi ekliyorsan yalnızca açık lisanslı olanları kullan (CC0, kamu malı, OFL veya MIT) ve [CREDITS.md](CREDITS.md) dosyasına yaz. *Volfied* oyununun kendisinden alınmış hiçbir şey ekleme lütfen.

## Lisans

Kod ve özgün içerik [MIT Lisansı](LICENSE) ile yayımlanır. Üçüncü taraf paketler ve yazı tipi kendi açık lisanslarını korur; listesi [CREDITS.md](CREDITS.md) dosyasında.

Neon Sector bağımsız ve ticari olmayan bir hayran projesidir. *Volfied* oyununun hak sahipleriyle bağlantısı yoktur ve onlar tarafından onaylanmamıştır.
