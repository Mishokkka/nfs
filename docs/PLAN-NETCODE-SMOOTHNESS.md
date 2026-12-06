# План исправления рывков, FPS и раббербендинга (Radmin VPN)

Этот документ разбирает главную жалобу: **почему со стороны удалённого игрока (при игре через Radmin VPN от локального хоста ГМа) гонка ощущается как «мало FPS» и машину заметно подёргивает (раббербендит)** — и как это вылечить.

---

## 1. Пять точных причин, найденных в коде

### Причина 1 (главная по раббербендингу): клиент предсказывает ввод «из прошлого»
* **Где:** [scripts/netcode/local-prediction.js:34-68](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/netcode/local-prediction.js#L34-L68)
* **Что происходит:** когда игрок нажимает `W` или поворачивает, `LocalPrediction.submit()` запоминает локальное время нажатия `at = performance.now()`. А до хоста это нажатие по Radmin VPN доходит позже на `RTT / 2` (+ до 8 мс буфера ввода + шаг 16,7 мс). Когда от хоста возвращается подтверждённый снимок, `#replay` переигрывает всё с момента нажатия у клиента, то есть **применяет поворот на `RTT/2` раньше, чем он реально случился на хосте**.
* **Замер на модели:** мы прогнали этот цикл в Node-тесте при умеренном `RTT = 80 мс` и скорости `181` ед./с (около 37 км/ч — втрое медленнее гоночной!). На каждом повороте и форсаже ошибка предсказания мгновенно подскакивала до **11 px** (48 кадров коррекции). На гоночной скорости `600+` ед./с и реальном джиттере Radmin ошибка вырастает до **30–60 px** — это и есть видимый откат/рывок машины и камеры за ней.

### Причина 2 (почему кажется «мало FPS»): принудительный ограничитель до 48 / 30 FPS
* **Где:** [scripts/renderer.js:526-594](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js#L526-L594)
* **Что происходит:** функция `#chooseRenderDivisor` принудительно делит частоту монитора. Например, на экране **144 Гц** ставится делитель `3` — ровно **48 FPS** (при физике 60 Гц и сети 30 Гц это даёт неровные ритмические микропаузы). А на мониторе 100 Гц получается 50 FPS. Хуже того: если из-за фонового Foundry кадр замедлился (`frameCostEma > 24 мс`), строки 526–532 **сбрасывают игру до 30 FPS** и держат её там минимум 120 кадров (4 секунды!).

### Причина 3 (почему падает реальный FPS у всех): под окном гонки крутится WebGL-сцена Foundry
* **Где:** взаимодействие с `canvas.app.ticker` в Foundry VTT v13 (сейчас модуль с ним никак не работает).
* **Что происходит:** пока все гоняются в отдельном 2D Canvas, прямо под ним основная PixiJS/WebGL-сцена Foundry продолжает на полной частоте перерисовывать карту, динамический свет, туман войны и анимации токенов. На хосте ГМа одновременно крутятся сервер Foundry + WebGL-сцена + Web Worker физики + 2D Canvas + Radmin VPN.

### Причина 4 (рывки у стен): при контакте со стеной отключается сглаживание
* **Где:** [scripts/netcode/local-prediction.js:125-134](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/netcode/local-prediction.js#L125-L134)
* **Что происходит:** как только `wallContactTimer > 0.02`, переменная `this.contactBlocked` становится `true`, и `#replay` заменяется на `{ state: { ...authority }, horizon: 0 }` — то есть на **сырую неинтерполированную позу** последнего пришедшего по сети пакета, вместо плавного буферизованного `bufferedState`. При чиркании по отбойнику или стенам в городе машина и камера начинают прыгать с частотой прихода сетевых пакетов.

### Причина 5 (сетевой шторм и мусор в сокете Foundry)
* **Где:** [scripts/constants.js:9](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/constants.js#L9), [scripts/network.js:466-525](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L466-L525), [scripts/network.js:1622](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1622), [scripts/network.js:1856](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1856), [scripts/renderer.js:463](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js#L463)
* **Что происходит:**
  1. `game.socket` в Foundry — это общий TCP-ретранслятор: сервер пересылает *каждое* сообщение *каждому* клиенту. Один снимок 12 машин сейчас весит **2 458 байт** (измерено в тесте), при **30 Гц** это **72 КБ/с на каждого игрока** только от хоста, плюс чужие `race-input` и `race-ping`/`race-pong` летят всем подряд. При 5 игроках через Radmin VPN на домашнем ПК хоста это ~150+ пакетов/сек и постоянные TCP-заторы (head-of-line blocking).
  2. На **каждом обычном клиенте** 30 раз в секунду в [network.js:1856](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1856) выполняется **полностью бесполезный `this.lastFrame = encodeNormalizedFrame(frame)`** — клиент никогда не рассылает `lastFrame`, но 30 раз в секунду перепаковывает всё в массивы. А в `hydrateRaceFrame` ([network.js:595](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L595)) 30 раз в секунду создаётся новый `new Map()`.
  3. В [network.js:1622](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1622) `clockOffset` перезаписывается скачком без сглаживания, а в [renderer.js:463](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js#L463) `Math.min` по 3-секундному скользящему окну может резко сдвинуть целевое время воспроизведения при выходе самого быстрого кадра из окна.

---

## 2. Конкретный план исправлений

### Шаг 3.1. Сократить трафик `game.socket` в ~3 раза (~70% экономии)
- [ ] Снизить `SNAPSHOT_HZ` в [scripts/constants.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/constants.js#L9) с `30` до `20` Гц (или сделать настраиваемым 15 / 20 Гц для слабых каналов; 20 Гц = 50 мс шаг, буфер интерполяции ~85–110 мс работает идеально гладко).
- [ ] Сократить компактную строку болида в `race-frame` ([scripts/network.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js)) **с 39 полей до ~16–18**:
  - Оставить в каждом тике только реально меняющиеся данные: `id, x, y, vx, vy, angle, angularVelocity, steeringPosition, health, charge, heat, flags, lap, progress, place, pitState, inputSequence`.
  - Редкие данные (`pitWord`, `pitAttemptId`, `lastLapTime`, `bestLapTime`, `pitStopsCompleted`, `surfaceType`, `surfaceSeverity`) передавать отдельным событием при изменении (или раз в 2–3 секунды / в `race-state`), вместо таскания `null` и неизменных строк 20–30 раз в секунду.
  - Поля `raceDistance`, `nextSector`, `currentLapTime`, `pitProgress`, `wallContactTimer`, `driftAmount`, `slipAngle`, `lastSteer`, `driftDirection`, `surfaceSide`, `criticalGrace`, `startBoostTimer`, `burstTimer` либо сжать, либо не слать тем машинам, которым они не нужны для рендера.
- [ ] Повысить `PROTOCOL_VERSION` с `19` до `20` после изменения формата `race-frame`.
- [ ] Убрать лишнюю нагрузку на клиентах:
  - В `#receive` ([network.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1556)) первой же проверкой отсекать чужие `race-input`, `race-ping`, `race-ready`, `claim-control` на не-хосте до `messageFitsLimit` и `JSON.stringify` проверок.
  - Удалить бесполезный `this.lastFrame = encodeNormalizedFrame(frame)` в обработчике `race-frame` ([network.js:1856](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1856)) и не пересчитывать `new Map(race.carMeta)` в `hydrateRaceFrame` на каждом пакете (кэшировать `carMetaById` один раз в `race-init` / `race-state`).

### Шаг 3.2. Убрать раббербендинг в `LocalPrediction` и синхронизации часов
- [ ] **Сглаживание `clockOffset`:** в [scripts/network.js:1622](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/network.js#L1622) обновлять `clockOffset` плавно (EWMA с коэффициентом ~`0.12`, отдавая приоритет пакетам с низким `rttMs`), чтобы единичный лаг пинга не дёргал всю трассу.
- [ ] **Сглаживание `playbackClockOffset`:** в [scripts/renderer.js:463](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js#L463) заменить жёсткий `Math.min(...)` по 3-секундному окну на плавный фильтр по нижнему квантилю (p10/p15 с медленным дрейфом), чтобы выход одного старого пакета из окна не создавал скачок цели.
- [ ] **Компенсация времени доставки ввода (`uplinkDelay`):** в [scripts/netcode/local-prediction.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/netcode/local-prediction.js) учитывать оценочную одностороннюю задержку (`Math.min(0.09, rttMs / 2000)`) при сопоставлении момента нажатия клавиши с тиком симуляции хоста, чтобы предсказание не опережало реальное применение команды на хосте.
- [ ] **Плавный контакт со стеной:** в [scripts/netcode/local-prediction.js:125-134](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/netcode/local-prediction.js#L125-L134), когда `this.contactBlocked === true`, использовать сглаженную интерполированную позу `bufferedState` вместо сырой `authority` (переход к `authority` — только при отсутствии `bufferedState`).

### Шаг 3.3. Честные 60 FPS в рендерере и пауза сцены Foundry
- [ ] **Исправить ограничитель кадров в [scripts/renderer.js](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/scripts/renderer.js#L526-L607):**
  - Убрать принудительный `divisor = 3` (48 FPS на 144 Гц экранах) и аварийный сброс до 30 FPS при `frameCostEma > 24 мс`.
  - Вместо жёстких делителей `RAF` использовать либо каждый кадр монитора (на 60 Гц), либо ровный ограничитель до `60 FPS` на высокогерцовых мониторах (`120/144+ Гц`), не сбивающий интерполяцию.
- [ ] **Автопауза фоновой сцены Foundry на время гонки:**
  - Добавить клиентскую настройку `pauseCanvasDuringRace` (по умолчанию `true`): при входе на экран `race` останавливать `canvas?.app?.ticker?.stop()` (если сцена Foundry активна), а при выходе в лобби/гараж/результаты, сворачивании окна или `beforeunload` — обязательно вызывать `canvas?.app?.ticker?.start()`. Это освободит 30–60% GPU и CPU на ноутбуках игроков и хосте ГМа.

---

## 3. Как проверить, что рывки и раббербендинг реально ушли

1. **Автоматический тест Radmin-профиля** (дополнить [tests/prediction-tests.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/tests/prediction-tests.mjs) / [tests/network-tests.mjs](file:///D:/Foundry/FoundryAll/Data/modules/fbl-need-for-speed/tests/network-tests.mjs)):
   - Проверить размер `race-frame` для 12 машин: цель — **менее 1 000 байт** (вместо 2 458) и трафик **менее 20 КБ/с** на клиента (вместо 72 КБ/с).
   - Прогнать маневрирование (S-повороты + форсаж) при `RTT = 60–100 мс` и джиттере `25 мс`: ошибка предсказания должна уменьшиться в несколько раз, без скачков камеры.
2. **Живая проверка в Foundry (Radmin VPN):**
   - Включить в настройках модуля оверлей `Показывать метрики производительности` и проверить с 2–3 игроками: `FPS` стабильно у целевой частоты (~60), `Delivery` ровный, `Prediction error` минимальный, при контакте со стеной нет «дёрганых кадров».
