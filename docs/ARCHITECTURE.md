# Архитектура модуля «Большие Гонки» (`fbl-need-for-speed`)

Актуальная карта модуля на версии `0.17.0`.

- **Целевая среда:** Foundry VTT v13 (проверено на `13.351`), совместимость — только v13.
- **Игровая система:** любая (`system-agnostic`), тематически оформлена под мир Forbidden Lands / город Аллантре.
- **Сценарий запуска:** локальный хост ГМа и подключение игроков через Radmin VPN.

---

## Как всё устроено простыми словами

Модуль открывает отдельное окно Foundry (`ApplicationV2`), внутри которого работает самостоятельная 2D-игра с четырьмя экранами:

1. **Гараж** — сборка болида из 7 узлов, настройка 5 характеристик, специализации и 2 талантов гонщика, просмотр расчётных показателей (`0–100`, `80–0`, сцепление в `g`) и запуск одиночного тест-драйва.
2. **Лобби («Заезд»)** — создание общей комнаты, подключение игроков, выбор трассы, кругов, ботов, пит-стопов и режима столкновений.
3. **Гонка** — Canvas 2D сцена с трассой, машинами, мини-картой, приборами HUD, звуковым миксом и диалогом пит-стопа.
4. **Результаты** — итоговый подиум по времени и пит-стопам.

### Поток данных во время заезда

```
[Игрок нажимает клавиши]
        │
        ├─► RaceInput (раз в 100 мс keepalive или сразу при изменении)
        │       ├──► LocalPrediction (клиент заранее сдвигает СВОЙ болид для отзывчивости)
        │       └──► game.socket ("module.fbl-need-for-speed") ──► [Хост (ГМ)]
        │
[Хост: Web Worker (или основной поток в fallback)]
        │   • Физика 60 Гц (fixed timestep 1/60 c)
        │   • ИИ ботов, столкновения капсул, стены, покрытия, круги и пит-стопы
        │   • Публикация снимков состояния (сейчас 30 Гц, протокол 20)
        └──► game.socket ──► [Все клиенты]
                                  │
                                  ├──► RaceRenderer (Canvas 2D: тайлы трассы + спрайты + HUD)
                                  └──► RaceSoundManager / BufferedLoops (Web Audio + one-shot Audio)
```

---

## Карта файлов модуля

### Точка входа, настройки и данные
| Файл | Назначение |
| --- | --- |
| [module.json](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/module.json) | Единый манифест Foundry VTT (`esmodules`, `styles`, `socket: true`, `compatibility.maximum: "13"`). |
| [scripts/main.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/main.js) | Хуки `init`/`ready`, регистрация настроек Foundry и меню звуковых файлов, кнопка запуска в `Journal Notes`, глобальное API `game.fblNeedForSpeed`. |
| [scripts/constants.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/constants.js) | Константы: `MODULE_ID`, `VERSION`, `PROTOCOL_VERSION` (`20`), частоты (`PHYSICS_HZ = 60`, `SNAPSHOT_HZ = 30`), палитры, `DEFAULT_CONFIG`. |
| [scripts/catalog.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/catalog.js) | Каталог деталей (7 категорий), 5 статов гонщика (бюджет 16), 8 специализаций, 12 талантов, нормализация и валидация сборки. |

### Приложение и интерфейс (`scripts/app/`, `templates/`, `styles/`)
| Файл | Назначение |
| --- | --- |
| [scripts/app.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app.js) | Тонкий реэкспорт `BigRacesApp`. |
| [scripts/app/racing-app.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/racing-app.js) | Окно `ApplicationV2 + HandlebarsApplicationMixin`: переключение экранов, привязка событий сети, штатные `DEFAULT_OPTIONS.actions`, подтверждение выхода. |
| [scripts/app/sound-paths-menu.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/sound-paths-menu.js) | Отдельное подменю Foundry для настройки 14 кастомных путей аудиофайлов (`templates/sound-paths-menu.hbs`). |
| [scripts/app/garage-controller.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/garage-controller.js) | Логика формы гаража, валидация очков гонщика, живое сравнение с сохранённой сборкой. |
| [scripts/app/lobby-controller.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/lobby-controller.js) | Настройки заезда, создание списка ботов (профили 1–4), запуск гонки и тест-драйва. |
| [scripts/app/race-runtime.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/race-runtime.js) | Жизненный цикл гонки на клиенте и хосте: запуск Web Worker (с откатом на основной поток), цикл `requestAnimationFrame`, обработка видимости вкладки. |
| [scripts/app/race-input.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/race-input.js) | Чтение клавиатуры (только когда фокус на гоночном Canvas), отправка ввода и keepalive, индикатор потери фокуса. |
| [scripts/app/pit-ui.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/pit-ui.js) | Модальный ввод слова на пит-стопе с проверкой ошибок и таймаутом подтверждения. |
| [scripts/app/race-hud.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/race-hud.js) | Тонкая обёртка для вызова `PitUi` при смене состояния пита (сам HUD рисуется в Canvas). |
| [scripts/app/tooltip-controller.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/tooltip-controller.js) | Изолированный портал всплывающих подсказок `data-nfs-tooltip` поверх `document.body`. |
| [scripts/app/view-state.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/view-state.js) | Сохранение фокуса, скролла и раскрытых `<details>` при перерисовках лобби. |
| [scripts/app/app-helpers.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/app-helpers.js) | Форматирование времени, сокращение названий деталей, `APP_SCREENS`. |
| [templates/app.hbs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/templates/app.hbs), [templates/sound-paths-menu.hbs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/templates/sound-paths-menu.hbs) | Handlebars-шаблоны основного окна и меню звуковых путей. |
| `styles/*.css`, `styles/*/*.css` | Стили, изолированные внутри `.fbl-need-for-speed`, адаптивность через `@container nfs` / `@container race`. |

### Физика и генерация трасс (`scripts/`, `scripts/physics/`)
| Файл | Назначение |
| --- | --- |
| [scripts/physics.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics.js) | **Монолит (~1600 строк):** `RaceSimulation`, параметры `deriveCarPhysics`, коллизии болидов/стен/декораций, логика кругов, таймера финиша, AFK-автопилота и пит-стопов. *(Кандидат на разбиение в Этапе 5)* |
| [scripts/physics/drive-model.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics/drive-model.js) | Общее кинематическое ядро движения, рулевой рейки, дрифта и шинного бюджета (`lateralAccelerationBudget`) для физики и предсказания. |
| [scripts/physics/car-motion.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics/car-motion.js) | Модификаторы покрытий (`road`, `grass`, `gravel`, `sand`, `paving`), форсаж, нагрев и вызов `applyDriveModel`. |
| [scripts/physics/bot-controller.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics/bot-controller.js) | ИИ ботов и временного автопилота: траектория, объезд машин, кривизна впереди, торможение в пит. |
| [scripts/physics/build-preview.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics/build-preview.js) | Прогон виртуальных замеров `0–100`, `80–0` и бокового `g` для предпросмотра в Гараже (с LRU-кэшем до 64 сборок). |
| [scripts/track.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/track.js) | **Монолит (2162 строки):** детерминированный `seededRng`, генерация 5 профилей трасс, переменная обочина и покрытия, пит-лейн, маски стен, расстановка декора и пространственная сетка. *(Кандидат на разбиение)* |
| [scripts/urban-track.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/urban-track.js) | Нерегулярный городской контур, переменная ширина улиц, второстепенные дороги, парки и кварталы застройки. |
| [scripts/scenery-geometry.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/scenery-geometry.js) | Геометрия столкновений и расстояний до дорог для прямоугольных зданий и круглых объектов. |

### Сеть, Worker и предсказание (`scripts/`, `scripts/netcode/`)
| Файл | Назначение |
| --- | --- |
| [scripts/network.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js) | **Монолит (~1700 строк):** весь транспорт поверх `game.socket`, схемы валидации, компактное кодирование `race-frame`, ping/pong, управление лобби и сброс осиротевшей сессии. *(Кандидат на разбиение в Этапе 5)* |
| [scripts/simulation-worker.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/simulation-worker.js) | Web Worker с фиксированным шагом 60 Гц, публикацией снимков 30 Гц с flow-control ACK и кэшем метаданных. |
| [scripts/netcode/local-prediction.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/netcode/local-prediction.js) | Клиентское предсказание локального болида: переигровка неподтверждённого ввода и сглаживание визуальной ошибки. |

### Графика и звук (`scripts/`, `scripts/rendering/`, `scripts/audio/`, `sounds/`)
| Файл | Назначение |
| --- | --- |
| [scripts/renderer.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js) | **Монолит (2237 строк):** буфер снимков и интерполяция, камера, LRU-кэш тайлов (до 16 тайлов 640×640), кэш подписей, оверлей метрик, ограничитель FPS. *(Кандидат на разбиение)* |
| [scripts/rendering/track-art.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/rendering/track-art.js) | Текстуры асфальта/грунта/брусчатки, палитры 6 окружений, заграждения перекрёстков, разметка. |
| [scripts/rendering/building-art.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/rendering/building-art.js) | Векторная отрисовка зданий сверху (крыши, фасады, трибуны, башни, склады). |
| [scripts/rendering/vehicle-sprites.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/rendering/vehicle-sprites.js) | Кэш винтажных кузовов (6 рам, до 36 спрайтов), поворачивающиеся передние колёса, фиолетовый кристалл и форсаж. |
| [scripts/rendering/race-instruments.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/rendering/race-instruments.js) | Canvas HUD: спидометр, время, позиция, шкалы заряда/прочности/нагрева, баннер предупреждений. |
| [scripts/rendering/grip-feedback.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/rendering/grip-feedback.js) | Гистерезис предупреждений о сносе и управляемом заносе. |
| [scripts/app/sound-manager.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/sound-manager.js) | Управление слоями непрерывного звука, однократными эффектами (до 12 голосов) и разблокировкой autoplay. |
| [scripts/audio/buffered-loops.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/audio/buffered-loops.js), [scripts/audio/loop-buffer.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/audio/loop-buffer.js) | Загрузка `.ogg` в Web Audio API, кроссфейд границ буфера для бесшовного цикла, мягкий компрессор. |

---

## Тесты и сборка

В [package.json](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/package.json) настроены автономные проверки на Node.js 22+ (не требуют запущенного Foundry):

- `npm test` (`npm run test:fast`) — 8 групп быстрых проверок: каталог, физика, протокол, предсказание, метаданные, CSS.
- `npm run test:integration` — 10 групп интеграционных тестов: Web Worker, рендерер, виртуальные клиенты, звук, контроллеры UI, старт в mock Foundry.
- `npm run test:soak` — длительные генеративные прогоны (сотни трасс и полных гонок с ботами).
- `npm run test:all` — все три профиля подряд.
- `npm run build` — упаковка чистого ZIP в `dist/`.
