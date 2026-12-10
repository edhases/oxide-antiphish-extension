# Oxide Antiphish — браузерне розширення

Перевірка посилань, текстів і скріншотів на фішинг **у один клік, не залишаючи вкладку**.
Це не копія сайту: розширення робить лише швидкі дії в місці, де щойно з’явилося підозріле —
клік по іконці, контекстне меню «Перевірити в Oxide» для виділеного тексту / посилання / сторінки,
скопійована вкладка для результату, бейдж вердикту на іконці, OCR скріншоту поточної вкладки.

Працює без входу (гостьові ліміти). Вхід через Oxide SSO синхронізує перевірки
і вмикає глибокий скан (SSL/DNS) відповідно до вашого тарифу — пароль плагін
ніколи не бачить і не зберігає (див. «SSO» нижче).

## Варіанти збірки (одне джерело)

| Артефакт | Двигун | Manifest |
|---|---|---|
| `chrome-mv3` | Chrome / Edge / Brave / Arc / інші Chromium | MV3 (service worker) |
| `chrome-mv2` | Chromium (legacy, для старіших збірок) | MV2 (browser_action) |
| `firefox-mv2` | Firefox (основна збірка Mozilla) | MV2 |
| `firefox-mv3` | Firefox ≥ 140 | MV3 (event page scripts) |

## Збірка (без жодних залежностей, лише Node ≥ 18)

```bash
npm run check     # валідація маніфестів + unit-тести + збірка
npm run build     # dist/oxide-antiphish-extension-<variant>-v<ver>.zip (+ .sha256)
```

Збірка самодостатня: власний zip-райтер, генератор іконок, валідатор — жодного `npm install`.
CI (GitHub Actions) на кожен push: `validate` → тести → збірка всіх чотирьох артефактів;
на тегу `v*` zip-файли публікуються як release assets із чек-сумами.

### Встановити вручну (розпаковане розширення)

1. Завантажте zip вашого варіанта з [Releases](../../releases) і розпакуйте, **або** клонуйте репо і виконайте `npm run build`.
2. **Chromium:** `chrome://extensions` → увімкніть **Developer mode** → **Load unpacked** → оберіть теку `dist/chrome-mv3`.
3. **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → оберіть `dist/firefox-mv2/manifest.json`
   (тимчасове встановлення; для постійного — підпис AMO, див. «Публікація»).
4. Натисніть іконку Oxide, вставте посилання і натисніть **Перевірити**.

## SSO-вхід

1. У popup/налаштуваннях натисніть **«Увійти через SSO»** — відкриється
   `https://auth.oxideteam.pp.ua/?client_id=oxide-antiphish&redirect_uri=<origin сайту>/&state=…`
   (той самий контракт, що й на сайті).
2. Після входу портал повертає на сайт Oxide; сайт кладе PocketBase JWT у `oxide_token`.
3. Єдиний content script розширення працює **лише на origin сайту Oxide** (+ localhost для розробки):
   він читає `oxide_token`/`pb_auth` і передає токен у `chrome.storage.local` розширення.
   Вкладку можна закривати — popup одразу покаже ваш email.
4. Вихід на сайті очищає і копію в розширенні; кнопка **«Вийти»** у плагіні чистить лише плагін.

Альтернатива: вставити токен або API-ключ (`X-API-Key`) вручну в налаштуваннях розширення.

## Приватність і footprint

- **Нуль фонового навантаження:** жодних таймерів, polling’у, websockets чи `alarms`.
  Фоновий worker — event-driven (лише install / клік меню / повідомлення від bridge).
- **Жодних content scripts на звичайних сайтах.** Єдиний скрипт — на origin сайту Oxide,
  `document_idle`, не читає DOM і не спостерігає за сторінкою; лише `localStorage["oxide_token"]`.
  Текст на перевірку береться з контекстних меню (`selectionText`/`linkUrl`) або полів popup.
  Той самий результат: ім’я розширення не живиться на кожній сторінці, пам’ять і CPU — близько нуля в простої.
- **Мінімальні дозволи:** `storage`, `contextMenus`, `activeTab` + host-доступ лише до
  `antiphish.oxideteam.pp.ua`, `auth.oxideteam.pp.ua`, `localhost:8080` (dev).
  Немає `tabs` (окрім `activeTab` на вимогу дії), `webRequest`, історії переглядів, `<all_urls>`.
- Токен лежить у `storage.local` (не `sync` — не копіюється між пристроями),
  надсилається лише на ваш API-base як Bearer/API-key. Дані на перевірку йдуть лише на Oxide API,
  який ви обрали в налаштуваннях (типово production; localhost для розробки).
- Жодного стороннього коду/трекінгу/телеметрії, жодного віддаленого JS (`eval` і `innerHTML` заборонені валідатором).

## Налаштування

- **Базовий URL API** — типово `https://antiphish.oxideteam.pp.ua`; для локального dev-сервера `http://localhost:8080`.
- Контекстне меню, бейдж вердикту на іконці (`OK`/`?`/`!` із кольором ризику).
- Ручний SSO-токен / API-ключ.

## Що вміє popup

- Перевірити текст/URL (`POST /api/analyze`, з токеном — `/api/user/analyze`) у форматі контракту сайту:
  `inputText`, `imageBase64`, `useRules`, `enabledThreatSources`.
- Заповнити поточною вкладкою, перевірити скріншот вкладки (OCR через той самий analyze).
- Глибокий скан (`POST /api/site-scan`, Start/Pro; інакше — зрозуміла підказка про апгрейд).
- Компактний результат: вердикт, впевненість, бари загроз, правила, ML-рядок; фідбек «Безпечно/Загроза».
- **Гість ≠ без функцій:** усе працює без входу в межах гостьових лімітів сервера.

## Тести

```bash
npm test          # unit: SSO URL, JWT-парсинг, payload, вибір ендпоінтів, помилки API, storage
npm run validate  # 4 маніфести: файли, MV2/MV3-форма, мінімальні дозволи, i18n-покриття, гігієна коду
```

Мануальні тести в реальних браузерах — [docs/MANUAL_TESTS.md](docs/MANUAL_TESTS.md)
(завантажте розпаковане, перевірте popup/меню/SSO/бейдж; звіт із цієї сесії додано туди ж).

## Публікація в стори

- **Chrome Web Store:** zip `chrome-mv3`, single-purpose justification: «перевірка посилань/текстів
  на фішинг через Oxide API; host-permissions лише для API та SSO-повернення сайту».
- **Firefox AMO:** zip `firefox-mv2`, gecko-id `oxide-antiphish@oxideteam.pp.ua`; застосунок самозбирається вищезгаданою командою, вихідний код = цей репозиторій (reviewer reproducible build: `npm run build`).

## Структура

```
manifests/            4 маніфести (джерело для збірки)
_locales/{uk,en}/     i18n
src/shared/api.js     ядро: storage, API-клієнт, SSO/JWT, нормалізація відповідей
src/popup/            popup + результат (також вкладка ?tab=1)
src/options/          налаштування та SSO
src/background/       меню, перевірка з меню, прийом токена
src/content/          site-bridge (лише origin сайту Oxide)
scripts/              build/validate/gen-icons (нуль залежностей)
test/                 unit-тести (node --test)
docs/MANUAL_TESTS.md  чекліст ручних тестів
```

Ліцензія: MIT. © Hases Oxide Team.
