Fonty hostowane lokalnie (Release 1.2, TASK-007B)

Rodziny: Inter, Manrope, Playfair Display - SIL Open Font License 1.1
(pelne teksty licencji: OFL-Inter.txt, OFL-Manrope.txt, OFL-PlayfairDisplay.txt).
Zrodlo plikow: Google Fonts (fonts.gstatic.com, Inter v21, Manrope v23,
Playfair Display v40), fonty zmienne (os wght), format WOFF2.

Pliki bez zmian (jak serwuje Google Fonts):
  inter-latin.woff2, inter-latin-ext.woff2,
  manrope-latin.woff2, manrope-latin-ext.woff2,
  playfair-display-latin.woff2, playfair-display-latin-ext.woff2

Pliki zmodyfikowane (wylacznie podzbior znakow, kontury bez zmian):
  inter-pl.woff2, manrope-pl.woff2 - 16 polskich liter (Ą Ć Ę Ł Ń Ś Ź Ż,
  wielkie i male) wyciete z plikow latin-ext. Dzieki temu przy polskim
  tekscie nie trzeba pobierac calego latin-ext; pozostale znaki latin-ext
  laduja sie tylko wtedy, gdy wystapia na stronie.
Inter i Manrope nie maja w licencji zastrzezonej nazwy fontu (Reserved Font
Name), wiec podzbior moze zachowac nazwe. Playfair Display ma zastrzezona nazwe,
dlatego jego pliki pozostaja niezmienione.

Deklaracje @font-face: koniec styles/main.css (blok "TASK-007B: fonty lokalne").
