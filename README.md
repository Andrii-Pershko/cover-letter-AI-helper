# AI-CL

Чесний match CV з вакансією і cover letter українською. Вакансію вставляєш текстом — сторінки не парсимо.

## Що потрібно перед аналізом

1. Профіль: ім'я, роки досвіду, стек, CV, контакти
2. Мінімум 2 проєкти-кейси для CL
3. Мінімум 2 **ідеальні cover letter**, написані тобою — еталон тону, не шаблон для копіювання

## Запуск у Docker

У `.env` постав прапорець `APP_ENV`:

- `dev` — live-сервер: зміни в коді підхоплюються самі, кеш `.next` лежить у корені проєкту.
- `production` — готовий образ з GHCR (`docker compose pull`), без `--build` на сервері.

```bash
cp .env.example .env
# встав GOOGLE_GENERATIVE_AI_API_KEY з https://aistudio.google.com/apikey
```

Dev (за замовчуванням у `.env.example`):

```bash
# APP_ENV=dev
docker compose up
```

Prod на VPS (образ уже зібраний у GitHub Actions, на сервері **без** `--build`):

```bash
# APP_ENV=production
docker compose pull
docker compose up -d
```

Локально зібрати production-образ (якщо треба перевірити Dockerfile):

```bash
docker build --target production -t ghcr.io/andrii-pershko/cover-letter-ai-helper:latest .
```

Відкрий [http://localhost:3401](http://localhost:3401), зареєструйся і заповни профіль.

Перший зареєстрований користувач підхопить уже наявні дані профілю (якщо вони були до auth). Наступні — порожній профіль.

## Локальна розробка без контейнера app

```bash
cp .env.example .env
docker compose up db -d
npx prisma migrate deploy
npm run dev
```

`DATABASE_URL` у `.env` для цього режиму — `localhost:3402` (хостовий порт Postgres). У контейнері app compose підміняє його на хост `db:5432`.

## Автопошук вакансій LinkedIn

Серверний worker `linkedin-worker` раз на годину перевіряє нові вакансії LinkedIn, відправляє їх у застосунок на аналіз і додає в розділ **«Пошук вакансій»** (`/vacancies`) ті, що проходять поріг (типово 60% середнього match). Для кожної рекомендованої вакансії готується cover letter. **Автовідгуку немає**: ти відкриваєш «Лист і відгук», сам подаєшся на LinkedIn і натискаєш «Я подався на вакансію» — вакансія потрапляє в Моніторинг.

Обмеження за замовчуванням: до **20 рекомендованих** вакансій на добу, до **60 аналізів** на добу (запобіжник для квоти Gemini), перевірка щогодини. Усе редагується на сторінці `/vacancies`. Вхід у LinkedIn — ручний, через noVNC; пароль ніде не зберігається, лише профіль браузера на серверному volume `linkedin_profile`.

У `.env` на сервері додай:

```bash
# внутрішній токен між app і linkedin-worker:
# виконай `openssl rand -hex 32` і встав отриманий рядок сюди
INTERNAL_API_TOKEN=встав_довгий_випадковий_рядок
# необовʼязково: чий профіль обслуговує worker (типово — перший користувач із профілем)
AUTO_SEARCH_OWNER_EMAIL=
LINKEDIN_CHECK_INTERVAL_MINUTES=60
NOVNC_PORT=6080
```

Production (VPS): CI збирає образ worker'а як тег `ghcr.io/andrii-pershko/cover-letter-ai-helper:linkedin-worker-latest`, `docker compose pull` підтягує його, а `docker compose up -d --force-recreate migrate app linkedin-worker` піднімає разом із застосунком. noVNC слухає лише `127.0.0.1:6080`; для входу прокинь SSH-тунель:

```bash
ssh -L 6080:127.0.0.1:6080 user@server
# у браузері: http://localhost:6080/vnc.html?autoconnect=1&resize=scale
```

Локально worker не запускається автоматично (важкий образ із Chromium): `docker compose --profile linkedin up -d --build linkedin-worker`. Логи: `docker compose logs -f linkedin-worker`. Якщо сесія LinkedIn протухла, у статусі `/vacancies` зʼявиться «Потрібне перелогінення LinkedIn» — відкрий noVNC і увійди знову. Ризик: автоматизація LinkedIn порушує його User Agreement, тож акаунт теоретично можуть обмежити; worker працює в помірному темпі й без автовідгуків.

## Команди БД

Користувач і назва бази — з `POSTGRES_USER` / `POSTGRES_DB` у compose
```bash
docker compose exec db pg_dump -U <postgres_user> <database> > backup.sql
# на новому сервері
docker compose up db -d
docker compose exec -T db psql -U <postgres_user> <database> < backup.sql
```
## Usefull

git pull
docker compose pull
docker compose up -d --force-recreate migrate app
