# Планировщик барабанного подиума

Статическое приложение для GitHub Pages: подбор материала опор, 3D, STL, раскрой,
план сборки и закупка. Без сервера и CDN.

## Публикация

1. Запушьте репозиторий на GitHub.
2. Settings → Pages → Deploy from a branch.
3. Branch: `main`, folder: `/ (root)`.
4. Откройте `https://<user>.github.io/<repo>/`.

Старый лендинг A14 сохранён в `legacy/index.html` и доступен по
`https://<user>.github.io/<repo>/legacy/`.

## Локальный запуск

```bash
python3 -m http.server 8765
# http://127.0.0.1:8765
```

## Файлы

- `index.html`, `styles.css`, `app.js`, `calc.js` — приложение.
- `data/materials.json` — марки и TDS-параметры.
- `data/prices.json` — ориентировочные цены (редактируются в интерфейсе).
- `vendor/` — Three.js локально.
- `SPEC.md` — техническое задание.

## Ограничения

- Только Vibrafoam SD10/16/26/40 и Sylomer SR11/18/28/42 (проверенные TDS).
- Цены ориентировочные, РФ/Москва; проверяйте у поставщика.
- Расчёт — модель SDOF + near4; кромка — предупреждение, не блок.
