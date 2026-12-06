# План исправлений и рефакторинга

Общая дорожная карта доведения модуля «Большие Гонки» до стабильной, плавной и удобной игры для сюжетной сессии в Foundry VTT v13 по Radmin VPN.

**Рекомендуемый порядок выполнения:**
**Этап 2 → Этап 1 → Этап 3 → Этап 4 → Этап 5**.
Сначала вырезаем ненужные подсистемы и мёртвый код (Этап 2), чтобы не чинить и не дробить то, что всё равно пойдёт под нож. Затем закрываем критичные баги сессии (Этап 1), чиним рывки и сеть (Этап 3), выравниваем баланс с пресетами (Этап 4) и в конце аккуратно нарезаем оставшиеся монолиты на небольшие файлы (Этап 5).

---

## Этап 2 (делать первым) — «Детоксикация»: убираем лишнюю сложность и мёртвый код

Цель — облегчить модуль, убрать искусственно накрученные нейросетью подсистемы и расчистить код перед правками геймплея.

- [x] **2.1. Полностью вырезать систему F5-восстановления гонки ГМа**
  - Удалить файлы `scripts/race-recovery.js`, `scripts/netcode/recovery-lease.js`, `scripts/netcode/recovery-probe.js`.
  - В [scripts/network.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js) удалить всю механику world-аренды `raceSession`, `RecoveryLeaseGuard`, `RecoveryProbe`, `RaceRecoveryStore`, `restoreSavedRace()`, `saveRecoveryCheckpoint()`, `takeRecoveryCheckpoint()`, `#writeSession()`, `#probeSavedRace()`, `#restoreCheckpoint()`, оставив простой одно-кликовый сброс осиротевшего лобби ГМом (`recoverOrphanedSession()` / `host-claim` / `session-offer`) без чекпоинтов и таймеров.
  - В [scripts/physics.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics.js) и [scripts/simulation-worker.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/simulation-worker.js) удалить `exportCheckpoint()`, `restoreCheckpoint()` и периодическую сериализацию каждые 30 тиков.
  - В [scripts/app/race-runtime.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/race-runtime.js) убрать `checkpointTimer` (500 мс), `#saveMainCheckpoint()` и передачу чекпоинтов в Worker.
  - В [scripts/main.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/main.js) удалить world-настройку `raceSession` и вызов `network.restoreSavedRace()`.
  - Оставить простой жизненный цикл: хост создал лобби → старт → финиш (либо сброс в лобби / закрытие лобби). Если ведущий реально вылетел — любой ГМ сбрасывает зависшее лобби одной кнопкой и запускает заезд заново.

- [x] **2.2. Упростить сборку и манифесты**
  - Удалить переусложнённый двухканальный публикатор `scripts/publish-manifest.mjs` и `tests/release-channel-tests.mjs`.
  - Объединить `module-source.json` обратно в единственный актуальный [module.json](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/module.json); обновить [scripts/build-module.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/build-module.mjs), [scripts/sync-version.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/sync-version.mjs) и [tests/metadata-tests.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/tests/metadata-tests.mjs).
  - Почистить `.github/workflows/checks.yml` (убрать лишний `publish-manifest.mjs`, оставить `npm run test:all`, `npm run build` и `gh release create`).

- [x] **2.3. Убрать мёртвый код, заглушки и лишние настройки**
  - Удалить старую скрытую HTML-разметку HUD из [templates/app.hbs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/templates/app.hbs), неиспользуемые `.nfs-hud*` стили из [styles/screens/race.css](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/styles/screens/race.css) и [styles/responsive.css](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/styles/responsive.css). Упростить [scripts/app/race-hud.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/race-hud.js).
  - Убрать фиктивный `ScreenStateMachine` из [scripts/app/app-helpers.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/app-helpers.js), удалить мёртвую строку `Кристаллический конденсатор` из `compactOptionName`.
  - В [scripts/app/racing-app.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/racing-app.js) перевести обработку кнопок на штатный `DEFAULT_OPTIONS.actions` в `ApplicationV2`, убрав ручной перехват `#onRootClick` по всему дереву окна.
  - В [scripts/main.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/main.js) убрать плоские пути аудио из главного меню Foundry: оставить 7 базовых настроек (`config: true`), а 14 путей звуковых файлов вынести в отдельное меню `game.settings.registerMenu` ([scripts/app/sound-paths-menu.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/sound-paths-menu.js)).

**Критерий готовности Этапа 2:** модуль заметно худеет (минус ~1500+ строк лишнего кода), `npm run test:fast` и `npm run test:integration` полностью зелёные.

---

## Этап 1 — Критичные баги живой сессии

Самые опасные проблемы, которые могут сорвать или испортить заезд игрокам.

- [x] **1.1. Безопасная раскладка клавиш (убрать `Ctrl + W`)**
  - В [scripts/app/race-input.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/race-input.js): дрифт = `Space`, форсаж = `ShiftLeft`/`ShiftRight`, таран = `KeyE`; `ControlLeft`/`ControlRight` удалены; расчёт руля `(right ? 1 : 0) - (left ? 1 : 0)`.
  - Обновлена легенда в [templates/app.hbs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/templates/app.hbs), [README.md](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/README.md) и тесты в [tests/app-architecture-tests.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/tests/app-architecture-tests.mjs) / [tests/ui-controller-tests.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/tests/ui-controller-tests.mjs).

- [x] **1.2. Словарь и ввод на пит-стопе**
  - В [scripts/physics.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics.js): 50 русских слов в нижнем регистре; регистронезависимая нормализация (`normalizePitWord`) на клиенте в [scripts/app/pit-ui.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/pit-ui.js) и на хосте.

- [x] **1.3. Автозавершение гонки и защита от AFK-зависания**
  - В [scripts/physics.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics.js): обратный отсчёт `30 с` после первого финишировавшего (`12 с`, если остались только боты) с баннером в Canvas HUD ([scripts/rendering/race-instruments.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/rendering/race-instruments.js)) и передачей `finishCountdown` (`fc`) в протоколе 20.
  - Разделены `inputAge` (разрыв связи) и `idleAge` (`12 с` на трассе / `20 с` в пит-стопе с активным keepalive → временный автопилот).
  - Для ГМа добавлен диалог с вариантом досрочного завершения **с публикацией текущих результатов** (`finishEarly()`) или сброса в лобби.

- [x] **1.4. Повторный клик по кнопке запуска и переоткрытие окна**
  - В [scripts/main.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/main.js): `openBigRaces()` при уже открытом окне вызывает `maximize()` + `bringToFront()`, иначе `render({ force: true })`. Обновлён [tests/startup-tests.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/tests/startup-tests.mjs).

- [x] **1.5. Ворота секторов, подтверждение выхода игроком и кэш звука клика**
  - В [scripts/physics.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics.js): широкие обочины `grassWidthLeft`/`grassWidthRight`, зачёт пересечения в заносе (`tangentSpeed > -30` без `forwardSpeed > -10`) и флаг `missedSector` для HUD при пропуске сектора.
  - В [scripts/app/racing-app.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/racing-app.js): подтверждение закрытия окна (`X`) для активного игрока в сетевой гонке.
  - В [scripts/app/sound-manager.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/app/sound-manager.js): кэширование `Audio`-экземпляра в `playUiClick()`.

**Критерий готовности Этапа 1:** ни одна горячая клавиша не закрывает браузер, пит-стоп комфортно проходится на русской раскладке, гонка всегда завершается, повторное открытие окна не роняет рендер.

---

## Этап 3 — Плавность, FPS и устранение раббербендинга (Radmin VPN)

Подробный технический разбор причин рывков и пошаговый план исправлений вынесен в отдельный документ: [PLAN-NETCODE-SMOOTHNESS.md](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/docs/PLAN-NETCODE-SMOOTHNESS.md).

Коротко:
- Уменьшить сетевой поток в ~3 раза (20 Гц вместо 30 Гц, ~16 полей болида вместо 39, отсев лишней работы на клиентах).
- Исправить `LocalPrediction` (учитывать задержку доставки ввода до хоста, не сбрасываться на сырые скачущие координаты при касании стены, сгладить `clockOffset`).
- Убрать принудительный ограничитель `48 FPS` на 144 Гц мониторах и паузить тяжёлый WebGL-рендер сцены Foundry на время гонки.

---

## Этап 4 — Баланс характеристик, пресеты гаража и UX для сессии

Подробный разбор дисбаланса, математических перекосов и дизайн UX вынесен в отдельный документ: [PLAN-BALANCE-AND-UX.md](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/docs/PLAN-BALANCE-AND-UX.md).

Коротко:
- Сузить огромный разрыв максимальной скорости (сейчас 90 против 172 км/ч) и усилить ценность управляемости в поворотах.
- Поправить слабые детали (`Бык`, `Тяжёлая ходовая`, `Расширенный корпус`) и стат гонщика `Напор` / формулу `Чувства ядра`.
- Добавить 4 готовых пресета сборки в Гараж, кнопку публикации итогов в чат Foundry и дублирование кнопки запуска на панель токенов.

---

## Этап 5 (финал) — Разбиение 4 монолитов на чистые модули

Выполняется в последнюю очередь на уже вычищенном и протестированном коде.

- [ ] **5.1. Разбить [scripts/network.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js)** (после Этапа 2 станет ~700–800 строк) на `scripts/network/protocol.js` (валидация схем и компактный кодек), `scripts/network/lobby-manager.js`, `scripts/network/race-network.js`.
- [ ] **5.2. Разбить [scripts/physics.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/physics.js)** (1652 строки) на `scripts/physics/car-factory.js` (`deriveCarPhysics`, `buildRaceCarMeta`), `scripts/physics/collisions.js`, `scripts/physics/pit-and-laps.js`, `scripts/physics/race-simulation.js`.
- [ ] **5.3. Разбить [scripts/renderer.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js)** (2237 строк) на `scripts/rendering/snapshot-buffer.js` (синхронизация часов и интерполяция), `scripts/rendering/track-tiles.js`, `scripts/rendering/camera.js`, `scripts/rendering/label-cache.js`, `scripts/rendering/race-renderer.js`.
- [ ] **5.4. Разбить [scripts/track.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/track.js)** (2162 строки) на `scripts/track/rng-geometry.js`, `scripts/track/circuit-generator.js`, `scripts/track/pit-generator.js`, `scripts/track/scenery-placer.js`, `scripts/track/spatial-query.js`.
- [ ] **5.5. Оставить тонкие реэкспорты** в `network.js`, `physics.js`, `renderer.js`, `track.js`, чтобы не ломать существующие импорты в тестах и внешнем коде.
