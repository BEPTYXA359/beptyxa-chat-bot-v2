# Beptyxa Chat Bot V2

> [@BeptyxaChatBot](https://t.me/BeptyxaChatBot)

![Node.js](https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=nodedotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript)
![grammY](https://img.shields.io/badge/grammY-1.44-2DA1C0?style=flat-square&logo=telegram)
![MongoDB](https://img.shields.io/badge/MongoDB-7-47A248?style=flat-square&logo=mongodb)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?style=flat-square&logo=fastify)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker)

## Возможности

- **🤖 AI-чат** — OpenAI, Groq, GLM (Z.ai), DeepSeek, Gemini, Claude, Grok (xAI) и OpenRouter со streaming в приватных чатах; слова-триггеры (`чатгпт`, `грок`, `глм`, …) можно переопределить своим словом в настройках; для GLM — выбор эндпоинта (баланс или кодинг план), встроенный веб-поиск (GLM, OpenRouter) включается тумблером
- **💱 Конвертация валют** — естественный язык (`конвертер 100 usd в тенге`), курсы с кэшированием и автообновлением
- **🎮 Цены Steam** — одна или несколько ссылок на игры → отдельный ответ для каждой с ценами во всех изданиях, DLC и бандлах; в Mini App можно выбрать таблицы в сообщении или карточку-картинку в стиле Steam. По кнопке «Получить цены DLC» карточка перерисовывается вместе с DLC-секцией и заменяет картинку в том же сообщении; карточка с DLC — в две колонки: обложка, издания и бандлы слева, список DLC справа, а что не влезло справа — продолжением на всю ширину под ними; помещается обычно около сорока DLC (карточку выше 2560 px Telegram пережимает), остальные уходят таблицей следом, а на карточке остаётся примечание «…и ещё N». Если сообщение уже нельзя отредактировать — готовая карточка (издания + DLC) уходит новым сообщением; если Telegram не принял карточку с DLC — DLC уходят таблицей. Цены игры и DLC кэшируются на 10 минут (как и бандлы), обложки — на час (берётся крупная из библиотеки Steam, если её нет — обычный header), настройки карточки запоминаются для каждого сообщения; если цены DLC уже в кэше — карточка сразу приходит с DLC-секцией и без кнопки, в табличном режиме страницы DLC уходят сразу за основным сообщением; всё в памяти процесса
- **🔍 Inline-режим** — `@BeptyxaChatBot <запрос>` из любого чата: сам определяет валюту, вопрос или Steam
- **⏰ Напоминания** — разовые, ежедневные, по дням недели, через день с учётом часового пояса и catch-up пропущенных; ежегодные и дни рождения с предупреждением за 1/3/7 дней, у дней рождения — возраст (Mini App)
- **💳 Подписки** — трекер платных подписок через Mini App: цена в любой валюте с пересчётом, период от недели до года, статистика «в месяц / в год» в валюте чата, напоминание о списании (за 1/3/7 дней) с кнопками «Оплачено» и «Без напоминаний», пауза, пресеты популярных сервисов
- **🏁 Формула-1** — подписка чата на итоги этапов: протоколы квалификаций, спринтов и гонок плюс кубки пилотов и конструкторов с дельтами после этапа (источник — Jolpica, без ключа); напоминания за свои интервалы (до 10) до любой сессии сезона, включая практики и спринт-квалификацию — протоколов для них источник не отдаёт; управление через Mini App
- **⛽ Топливо** — актуальные цены топлива в чате: «топливо» или `/fuel` — сводная таблица «вид топлива × сеть» либо картинка в светлой типографике с фирменными плашками АЗС (Лукойл, Роснефть, Татнефть), дельтами и датами изменений; подписка чата на уведомления «было → стало» таблицей или предупреждающей карточкой (красная при росте, зелёная при снижении); формат цен и формат уведомлений переключаются в Mini App независимо, без дублей; данные проверяются раз в час
- **🚗 Номера машин** — сохранение автомобильных номеров и владельцев через Mini App: авто-нормализация латиницы-двойников, уникальность номера в рамках чата; поиск прямо в чате — `автономер <номер или имя>` или `/plates <запрос>`: совпадения по части номера или имени приходят одной картинкой с карточками как в Mini App, без запроса — все номера чата (в колонку, до 48 на картинку)
- **⚙️ Telegram Mini App** — веб-приложение для управления API-ключами, системным промптом, напоминаниями, подписками и номерами машин
- **💬 Chatterbox** — AI-участник чата: спонтанные реплики с настраиваемой вероятностью, принудительный вызов словом (`балабол <фраза>`, переименовывается), ответы на реплаи на свои сообщения; LLM — любой подключённый провайдер

## Стек

- **Runtime:** Node.js 22+, TypeScript 5.9 (strict mode)
- **Bot Framework:** grammY (`auto-retry`, `stream`)
- **Web Server:** Fastify 5 (REST API для Mini App)
- **Database:** MongoDB 7
- **AI Providers:** OpenAI SDK (в т.ч. для OpenAI-совместимых API: GLM, DeepSeek, Gemini, Anthropic, xAI, OpenRouter), Groq SDK
- **Task Scheduling:** Agenda (Mongo-based), node-schedule
- **Validation & Security:** Zod, AES-256-CBC (шифрование API-ключей), HMAC-SHA-256 (Telegram initData)
- **Infrastructure:** Docker (multi-stage), Docker Compose, GitHub Actions (CI/CD → SSH deploy), Playwright + Chromium для генерации изображений

---

## Быстрый запуск

### 1. Клонирование и установка зависимостей

```bash
git clone https://github.com/BEPTYXA359/beptyxa-chat-bot-v2.git
cd beptyxa-chat-bot-v2
npm ci
# браузер нужен для карточек Steam и топлива и для части тестов; на Linux добавьте --with-deps
npx playwright install chromium
```

### 2. Настройка переменных окружения

```bash
cp .env.example .env
```

Заполните все обязательные поля:

```env
BOT_TOKEN = your_telegram_bot_token
EXCHANGE_APP_ID = your_openexchangerates_app_id
MONGO_URI = mongodb+srv://user:password@cluster.mongodb.net/?retryWrites=true&w=majority
MONGO_DB_NAME = test
ENCRYPTION_KEY = your_32_character_key_here
GROQ_API_KEY = your_groq_api_key
GROQ_MODEL = openai/gpt-oss-20b
PORT = 3000
APP_URL = https://your-ngrok-url.ngrok-free.dev
APP_SHORTNAME = app
```

### 3. Запуск в режиме разработки

```bash
npm run dev
```

---

## Сборка и проверка типов

```bash
# Проверка типов без генерации кода
npm run typecheck

# Продакшен-сборка
npm run build

# Запуск собранного приложения
npm start
```

## Docker

```bash
docker-compose up -d --build
```
