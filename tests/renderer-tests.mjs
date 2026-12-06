import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

globalThis.foundry = { utils: { deepClone: structuredClone } };
globalThis.Path2D = class {
  constructor() { this.commands=[]; }
  moveTo(x,y) { this.commands.push(["move",x,y]); }
  lineTo(x,y) { this.commands.push(["line",x,y]); }
  quadraticCurveTo() {}
  arc() {}
  closePath() {}
};
globalThis.ResizeObserver = class {
  constructor(callback) { this.callback = callback; this.disconnected = false; }
  observe() {}
  disconnect() { this.disconnected = true; }
};
const rafCallbacks = new Map();
let nextRaf = 1;
globalThis.requestAnimationFrame = (callback) => {
  const id = nextRaf++;
  rafCallbacks.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = (id) => rafCallbacks.delete(id);
globalThis.window = { devicePixelRatio: 1 };

const gradient = { addColorStop() {} };
function makeContext() {
  const target = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: (text) => ({ width: String(text).length * 8 })
  };
  return new Proxy(target, {
    get(object, key) {
      if (key in object) return object[key];
      return () => {};
    },
    set(object, key, value) {
      object[key] = value;
      return true;
    }
  });
}

function makeCanvas() {
  const canvas = {
    width: 0,
    height: 0,
    parentElement: null,
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    getContext: () => makeContext()
  };
  canvas.parentElement = canvas;
  return canvas;
}

let createdCanvasCount = 0;
globalThis.document = { createElement: () => {
  createdCanvasCount += 1;
  return makeCanvas();
} };

const { generateTrack } = await import(pathToFileURL(path.join(root, "scripts/track.js")).href);
const { RaceRenderer } = await import(pathToFileURL(path.join(root, "scripts/renderer.js")).href);
const { VehicleSprites } = await import(pathToFileURL(path.join(root, "scripts/rendering/vehicle-sprites.js")).href);
const { TrackArt } = await import(pathToFileURL(path.join(root, "scripts/rendering/track-art.js")).href);
const track = generateTrack("renderer-countdown", 2);

// HTML Canvas starts at 300x150. The first computed backing size may already
// match it, including a different CSS size at a lower output scale.
for (const [cssWidth, cssHeight, dpr] of [[300, 150, 1], [600, 300, .5]]) {
  const previousDpr = window.devicePixelRatio;
  window.devicePixelRatio = dpr;
  const canvas = makeCanvas();
  canvas.width = 300; canvas.height = 150;
  canvas.getBoundingClientRect = () => ({ width: cssWidth, height: cssHeight });
  const renderer = new RaceRenderer(canvas, track, { localCarId: "driver" });
  assert.ok(renderer.instruments.layout, "initial matching backing size skipped the instruments");
  assert.equal(renderer.instruments.layout.width, cssWidth);
  assert.equal(renderer.instruments.layout.height, cssHeight);
  assert.equal(renderer.outputScale, dpr);
  assert.ok(renderer.minimapProjection, "initial matching backing size skipped the minimap");
  assert.equal(renderer.background.width, 300);
  assert.equal(renderer.background.height, 150);
  const { buildRaceCarMeta } = await import("../scripts/physics.js");
  const { cloneDefaultBuild } = await import("../scripts/catalog.js");
  const meta = buildRaceCarMeta({ id: "driver", name: "Driver", build: cloneDefaultBuild() });
  const car = { ...meta, x: track.start.x, y: track.start.y, angle: 0, vx: 0, vy: 0,
    place: 1, lap: 0, progress: 0, health: meta.maxHealth, charge: meta.maxCharge, heat: 0, pitState: "track" };
  const snapshot = { cars: [car], tick: 1, simulationTime: 1, time: 1, countdown: 0, started: true, laps: 3 };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  assert.doesNotThrow(() => renderer.render(performance.now() + 100), "priority label crashed without HUD layout");
  const projection = renderer.minimapProjection, builds = renderer.instruments.staticBuilds;
  for (let i = 0; i < 5; i++) renderer.resize();
  assert.equal(renderer.instruments.staticBuilds, builds, "unchanged resize rebuilt the HUD");
  assert.equal(renderer.minimapProjection, projection, "unchanged resize rebuilt the minimap");
  renderer.destroy(); window.devicePixelRatio = previousDpr;
}

// Dense urban scenery is still baked into bounded static layers. Pavers add
// one small texture; closing a city view must release it with the old assets.
{
  const city = generateTrack("city-render-budget",3,"city");
  const urbanRenderer = new RaceRenderer(makeCanvas(),city);
  const painted=[],context=makeContext();context.fill=path=>painted.push(path);
  urbanRenderer.art.paintRoad(context,urbanRenderer.trackPath,city.width);
  assert.deepEqual(painted,urbanRenderer.art.roadBands,"city asphalt fell back to a constant-width stroke");
  const asphalt=urbanRenderer.art.roadBands[2].commands;
  for(const index of [0,Math.floor(city.samples.length/3),Math.floor(city.samples.length*2/3)]) {
    const p=city.samples[index],vertex=asphalt[index];
    assert.ok(Math.abs(((vertex[1]-p.x)*p.nx+(vertex[2]-p.y)*p.ny)*2-p.roadWidth)<1e-7,"drawn asphalt width differs from physics");
  }
  assert.equal(urbanRenderer.art.canvases.length,3);
  assert.ok(urbanRenderer.art.cityClosures.length>0 && urbanRenderer.art.cityClosures.length<=64);
  const textures=[...urbanRenderer.art.canvases];
  urbanRenderer.destroy();
  for(const canvas of textures)assert.equal(canvas.width*canvas.height,1);
  assert.equal(urbanRenderer.art.cityClosures.length,0);
}

// Surface transitions must occur at the same midpoint in static paint and
// nearest-point terrain queries, rather than one sample apart.
{
  const t=generateTrack('surface-seam-paint',2),p=t.samples[0],q=t.samples[1];
  p.surfaceLeft='grass';q.surfaceLeft='sand';
  const r=new RaceRenderer(makeCanvas(),t);
  const expected={x:(p.x+p.nx*t.width/2+q.x+q.nx*t.width/2)/2,y:(p.y+p.ny*t.width/2+q.y+q.ny*t.width/2)/2};
  for(const material of ['grass','sand'])assert.ok(r.runoffSurfacePaths[material].commands.some(([,x,y])=>Math.hypot(x-expected.x,y-expected.y)<1e-7),'paint omitted the shared material seam');
  const {nearestTrackPoint}=await import(pathToFileURL(path.join(root,'scripts/track.js')).href);
  for(const [fraction,material] of [[.25,'grass'],[.75,'sand']])assert.equal(nearestTrackPoint(t,p.x+(q.x-p.x)*fraction,p.y+(q.y-p.y)*fraction,0).point.surfaceLeft,material);
  r.destroy();
}

// Continuous telemetry must not allocate paint. Only three discrete damage
// variants can exist for each of the twelve cars, with a hard LRU memory bound.
{
  const sprites = new VehicleSprites();
  const frames = ["arrow", "spider", "keel", "bull", "turtle", "allantry"];
  const bodies = [];
  for (let i = 0; i < 12; i++) {
    const car = { color: "#6ab", health: 100, maxHealth: 100,
      appearance: { frame: frames[i % 6], number: i + 1, halfLength: 26, halfWidth: 14 } };
    for (const damage of [{}, { health: 24 }, { disabled: true }]) {
      const first = sprites.get({ ...car, ...damage });
      bodies.push(first);
      const before = createdCanvasCount;
      for (let tick = 0; tick < 30; tick++) {
        assert.equal(sprites.get({ ...car, ...damage, x: tick * 10, angle: tick * .03,
          place: 1 + tick % 12, heat: tick * 3, boost: Boolean(tick % 2), ram: true }), first);
        sprites.drawSteeringWheels(makeContext(), { ...car, steeringPosition: Math.sin(tick) });
      }
      assert.equal(createdCanvasCount, before, "continuous state rebuilt a chassis canvas");
    }
  }
  assert.equal(sprites.bodies.size, 36);
  assert.equal(sprites.generated, 36);
  assert.ok(bodies.reduce((pixels, canvas) => pixels + canvas.width * canvas.height, 0) * 4 < 3_250_000,
    "body sprites exceeded their 3.25 MB RGBA budget");
  sprites.get({ color: "invalid-color", health: 100, maxHealth: 100 });
  assert.equal(sprites.bodies.size, 36, "cache grew beyond twelve cars with three damage states");
  assert.equal(bodies[0].width, 1, "evicted backing store was not released");
  const shared = [sprites.halo, sprites.flame, sprites.hotCore, sprites.frontWheel];
  sprites.destroy(); sprites.destroy();
  assert.equal(sprites.bodies.size, 0);
  for (const canvas of [...bodies, ...shared]) assert.equal(canvas.width * canvas.height, 1);

  const art = new TrackArt(track);
  const sources = art.canvases.slice();
  assert.equal(sources.length, 2);
  const before = createdCanvasCount;
  for (let i = 0; i < 20; i++) {
    art.paintRoad(makeContext(), new Path2D(), track.width);
    art.paintMarkings(makeContext());
  }
  assert.equal(createdCanvasCount, before, "static painting allocated another texture");
  art.destroy(); art.destroy();
  for (const canvas of sources) assert.equal(canvas.width * canvas.height, 1);
  assert.equal(art.asphalt, null);
  assert.equal(art.grid, null);
}


// Network reconciliation must remain continuous. Reintroducing a fixed fraction
// of authoritative position on every 10 Hz snapshot makes the car and camera
// visibly jump forward and backward.
{
  const rendererSource = fs.readFileSync(path.join(root, "scripts/renderer.js"), "utf8");
  const physicsSource = fs.readFileSync(path.join(root, "scripts/physics.js"), "utf8");
  const hudSource = fs.readFileSync(path.join(root, "scripts/app/race-hud.js"), "utf8");
  const raceCss = fs.readFileSync(path.join(root, "styles/screens/race.css"), "utf8");
  assert.doesNotMatch(rendererSource, /state\.x\s*\+=\s*\(authoritative\.x\s*-\s*state\.x\)\s*\*/, "fixed-fraction reconciliation returned");
  assert.doesNotMatch(rendererSource, /forwardSpeed \*= Math\.exp\(-0\.045/, "obsolete duplicate drag model returned");
  assert.doesNotMatch(rendererSource, /1000 \/ 45/, "hard-coded 45 Hz renderer timing returned");
  assert.match(rendererSource, /this\.#drawHighResolutionTrackTiles\(ctx, worldScale\)/, "high-resolution track tile rendering is missing");
  assert.match(rendererSource, /#drawTrackLayerRegion\(ctx/, "regional track-layer painting is missing");
  assert.match(rendererSource, /fadedPaths/, "faded path cache is missing");
  assert.doesNotMatch(rendererSource, /geometry\.fadedSegments/, "obsolete per-segment fade geometry returned");
  assert.match(rendererSource, /#chooseRenderDivisor\(refreshHz, targetFps\)/, "adaptive render divisor is missing");
  assert.match(rendererSource, /displayRefreshHz/, "display refresh-rate tracking is missing");
  assert.match(rendererSource, /renderDivisor/, "render divisor state is missing");
  assert.match(rendererSource, /const presentationDt = rawDt/, "presentation timestep no longer follows RAF time");
  assert.match(rendererSource, /smoothAuthoritativePresentation/, "authoritative smoothing toggle is missing");
  assert.match(rendererSource, /PLACE_ORDER_STABILITY_MS = 180/, "place-order stabilization window changed unexpectedly");
  assert.match(rendererSource, /#stabilizeRaceOrder\(snapshot, now\)/, "race order stabilization is not applied");
  assert.doesNotMatch(rendererSource, /elapsed < this\.renderInterval - 1/, "legacy interval-skipping gate returned");
  assert.match(rendererSource, /trackTileReuses/, "track tile reuse telemetry is missing");
  assert.match(rendererSource, /TRACK_TILE_OVERLAP_PX/, "track tile overlap guard is missing");
  const staticTrackPaint = rendererSource.slice(rendererSource.indexOf("  #paintStaticTrack("), rendererSource.indexOf("\n  #drawScenery("));
  assert.ok(staticTrackPaint.indexOf("#drawBoundaryWallGeometry") < staticTrackPaint.indexOf("this.#drawScenery("),
    "solid scenery must be painted after fence geometry");
  assert.match(rendererSource, /RAF p50/);
  assert.match(rendererSource, /#drawRaceHud\(ctx, focus, snapshot, width, height\)/);
  assert.doesNotMatch(rendererSource, /surfaceSeverity\s*>\s*0\.06\s*\|\|\s*wallContactTimer/,
    "ordinary runoff must not disable client prediction");
  assert.match(hudSource, /mode: "canvas"/);
  assert.match(hudSource, /domWrites: 0/);
  assert.doesNotMatch(hudSource, /requestIdleCallback/);
  assert.doesNotMatch(hudSource, /textContent\s*=/);
  assert.doesNotMatch(raceCss, /\.nfs-hud\b|\.nfs-canvas-hud\b/);
  assert.match(raceCss, /contain: layout paint style/);
  assert.doesNotMatch(raceCss, /animation: nfs-heat-pulse/);
  assert.doesNotMatch(raceCss, /transition: width 100ms/);
}

// A late network/worker frame must not rewind the presentation clock. The old
// latest-arrival anchor moved the whole scene backwards whenever packet latency
// increased, which looked like severe ping even with cheap Canvas rendering.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track, {
    networkRenderDelay: 0.12,
    maxExtrapolation: 0.34,
    enableLocalPrediction: false
  });
  const origin = performance.timeOrigin;
  const base = performance.now() + 100;
  const frame = (tick, simulationTime) => ({
    tick, simulationTime, time: simulationTime, countdown: 0, started: true,
    finished: false, laps: 1, requiredPitStops: 0, finishOrder: [], cars: []
  });
  renderer.pushSnapshot(frame(1, 1), { source: "worker", generatedAt: origin + base });
  renderer.render(base + 150);
  const beforeLateFrame = renderer.playbackTargetTime;
  renderer.pushSnapshot(frame(2, 1.1), { source: "worker", generatedAt: origin + base + 500 });
  renderer.render(base + 520);
  assert.ok(renderer.playbackTargetTime >= beforeLateFrame,
    `late frame rewound presentation: ${renderer.playbackTargetTime}/${beforeLateFrame}`);
  assert.ok(renderer.playbackClockOffset < renderer.playbackOffsetSample,
    "late offset sample replaced the low-latency clock estimate");
  renderer.destroy();
}

// Position changes must not invalidate the expensive label sprite. The rank is
// drawn as a cheap dynamic overlay, while the stable car name remains cached.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track, { localCarId: "car-a" });
  const base = performance.now() + 100;
  const car = {
    id: "car-a", x: track.start.x, y: track.start.y, vx: 0, vy: 0,
    angle: Math.atan2(track.start.ty, track.start.tx), health: 100, maxHealth: 100,
    charge: 100, maxCharge: 100, heat: 0, overheated: false, lap: 0,
    progress: 0, raceDistance: 0, place: 1, finished: false, disabled: false,
    color: "#ffffff", name: "Испытатель", pitState: "track", pitProgress: 0,
    surfaceSeverity: 0, wallContactTimer: 0, prediction: {}
  };
  const rival = { ...car, id: "car-b", name: "Соперник", place: 2, x: car.x - 40 };
  const snapshot = {
    tick: 1, simulationTime: 1, time: 1, countdown: 0, started: true,
    finished: false, laps: 3, requiredPitStops: 0, finishOrder: [], cars: [car, rival]
  };
  const twoCars = snapshot;
  renderer.setSimulationFrame(twoCars, twoCars, 0);
  renderer.render(base);
  const afterFirstLabel = renderer.getPerformanceStats();
  const overtaken = {
    ...twoCars, tick: 2, simulationTime: 1.02,
    cars: [{ ...car, place: 2 }, { ...rival, place: 1 }]
  };
  renderer.setSimulationFrame(twoCars, overtaken, 1);
  renderer.render(base + 60);
  assert.deepEqual(renderer.presentationOrder, ["car-a", "car-b"], "one transient rank frame must not change displayed order");
  renderer.setSimulationFrame(twoCars, overtaken, 1);
  renderer.render(base + 260);
  assert.deepEqual(renderer.presentationOrder, ["car-b", "car-a"], "a sustained overtake must eventually update displayed order");
  const afterOvertake = renderer.getPerformanceStats();
  assert.equal(afterOvertake.labelCacheMisses, afterFirstLabel.labelCacheMisses, "rank changes must not allocate another label canvas");
  assert.equal(afterOvertake.labelCacheSize, afterFirstLabel.labelCacheSize);
  assert.ok(afterOvertake.labelCacheHits >= 2);
  assert.equal(afterOvertake.vehicleSpritesGenerated, afterFirstLabel.vehicleSpritesGenerated,
    "overtaking rebuilt chassis paint");
  assert.ok(afterOvertake.vehicleSpriteHits >= 2);
  const artSources = [...renderer.art.canvases, ...renderer.vehicleSprites.bodies.values(),
    renderer.vehicleSprites.halo, renderer.vehicleSprites.flame, renderer.vehicleSprites.hotCore, renderer.vehicleSprites.frontWheel];
  renderer.destroy();
  for (const canvas of artSources) assert.equal(canvas.width * canvas.height, 1);
}


// Entering a runoff material on a remote client must keep the predicted pose.
// Falling back to the 140 ms delayed snapshot buffer created a backward/forward
// pop that was visible only to players, never to the authoritative GM.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track, {
    localCarId: "car-surface",
    enableLocalPrediction: true,
    networkRenderDelay: 0,
    maxExtrapolation: 0.3
  });
  const base = performance.now() + 300;
  const car = {
    id: "car-surface", x: track.start.x, y: track.start.y, vx: track.start.tx * 120, vy: track.start.ty * 120,
    angle: Math.atan2(track.start.ty, track.start.tx), health: 100, maxHealth: 100,
    charge: 100, maxCharge: 100, heat: 0, overheated: false, lap: 0,
    progress: 0, raceDistance: 0, place: 1, finished: false, disabled: false,
    color: "#ffffff", name: "Surface test", pitState: "track", pitProgress: 0,
    inputSequence: 1, surfaceSeverity: 0, surfaceType: "road", surfaceSide: 0,
    wallContactTimer: 0,
    prediction: {
      maxSpeed: 420, acceleration: 240, reverseAcceleration: 95, braking: 300,
      steerRate: 1.5, lateralGrip: 2.8, longitudinalDrag: 0.25, rollingDrag: 20,
      spinResistance: 1, recovery: 1, offroadGrip: 1, boostDrain: 25,
      heatRate: 40, cooling: 5
    }
  };
  const frame = (tick, simulationTime, nextCar) => ({
    tick, simulationTime, time: simulationTime, countdown: 0, started: true,
    finished: false, laps: 3, requiredPitStops: 0, finishOrder: [], cars: [nextCar]
  });
  renderer.setLocalInput({ throttle: 1, steer: 0 }, 1);
  renderer.pushSnapshot(frame(1, 1, car), { generatedAt: performance.timeOrigin + base });
  renderer.render(base + 20);
  renderer.pushSnapshot(frame(2, 1.033, {
    ...car,
    x: car.x + car.vx * 0.033,
    y: car.y + car.vy * 0.033,
    surfaceSeverity: 0.62,
    surfaceType: "grass"
  }), { generatedAt: performance.timeOrigin + base + 33 });
  renderer.render(base + 60);
  assert.equal(renderer.predictionBlocked, false, "runoff transition disabled local prediction");
  assert.ok(renderer.predictionState, "prediction state was discarded on runoff transition");
  renderer.destroy();
}

// Normal race zoom must use the bounded tile cache instead of repainting the
// complete vector circuit every frame. Missing tiles are temporarily covered by
// cropped regions of the whole-track bitmap while the nearest tiles warm up.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track, { localCarId: "car-tile" });
  const car = {
    id: "car-tile", x: track.start.x, y: track.start.y, vx: 0, vy: 0,
    angle: Math.atan2(track.start.ty, track.start.tx), health: 100, maxHealth: 100,
    charge: 100, maxCharge: 100, heat: 0, overheated: false, lap: 0,
    progress: 0, raceDistance: 0, place: 1, finished: false, disabled: false,
    color: "#ffffff", name: "Тайловый тест", pitState: "track", pitProgress: 0,
    surfaceSeverity: 0, wallContactTimer: 0, prediction: {}
  };
  const snapshot = {
    tick: 1, simulationTime: 1, time: 1, countdown: 2.5, started: false,
    finished: false, laps: 3, requiredPitStops: 0, finishOrder: [], cars: [car]
  };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  const base = performance.now() + 200;
  for (let index = 0; index < 24; index += 1) renderer.render(base + index * 20);
  const stats = renderer.getPerformanceStats();
  assert.equal(stats.trackRenderMode, "tiles");
  assert.ok(stats.trackVisibleTiles > 0);
  assert.ok(stats.trackTileGenerated > 0);
  assert.ok(stats.trackTileAllocations > 0);
  assert.ok(stats.trackTileCacheSize <= 16, "tile cache exceeded its hard memory bound");
  assert.ok(Number.isFinite(stats.rafP95));
  renderer.destroy();
}

// Once the tile cache is full, new camera regions must recycle existing Canvas
// backing stores rather than allocate and destroy a new GPU resource every time.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track);
  const snapshot = {
    tick: 1, simulationTime: 1, time: 1, countdown: 0, started: true,
    finished: false, laps: 3, requiredPitStops: 0, finishOrder: [], cars: []
  };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  const base = performance.now() + 300;
  for (let index = 0; index < 80; index += 1) {
    const sample = track.samples[(index * 17) % track.samples.length];
    renderer.camera.x = sample.x;
    renderer.camera.y = sample.y;
    renderer.camera.initialized = true;
    renderer.render(base + index * 20);
  }
  const stats = renderer.getPerformanceStats();
  assert.ok(stats.trackTileGenerated > 16, "test did not traverse enough unique tile regions");
  assert.ok(stats.trackTileReuses > 0, "full tile cache allocated instead of recycling a backing store");
  assert.ok(stats.trackTileAllocations <= 16, "tile canvas allocation exceeded cache capacity");
  renderer.destroy();
}

// A real 60 Hz display often reports RAF intervals slightly below 16.67 ms.
// These callbacks must all render instead of being phase-gated into 30 FPS.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track);
  const snapshot = {
    tick: 1, simulationTime: 1, time: 1, countdown: 0, started: true,
    finished: false, laps: 3, requiredPitStops: 0, finishOrder: [], cars: []
  };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  const base = performance.now() + 50;
  for (let index = 0; index < 12; index += 1) renderer.render(base + index * 16.2);
  assert.equal(renderer.renderedFrames, 12, "60 FPS mode skipped valid RAF callbacks");
  const stats = renderer.getPerformanceStats();
  assert.ok(stats.rafP50 > 15 && stats.rafP50 < 17);
  renderer.recordSnapshotDelivery(16.8, "worker");
  renderer.recordSnapshotDelivery(17.1, "worker");
  assert.equal(renderer.getPerformanceStats().deliverySource, "worker");
  assert.ok(renderer.getDiagnosticReport().recentRafMs.length > 0);
  renderer.destroy();
}


// High-refresh displays must not render every 144 Hz callback when the module is
// targeting roughly 60 FPS. On Foundry/Electron a stable 48 FPS divisor leaves
// compositor headroom; 72 FPS produced periodic presentation stalls despite cheap drawing.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track);
  const snapshot = {
    tick: 1, simulationTime: 1, time: 1, countdown: 0, started: true,
    finished: false, laps: 3, requiredPitStops: 0, finishOrder: [], cars: []
  };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  const base = performance.now() + 1000;
  for (let index = 0; index < 120; index += 1) renderer.render(base + index * (1000 / 144));
  const stats = renderer.getPerformanceStats();
  assert.equal(stats.renderDivisor, 3, "144 Hz display did not select the stable 48 FPS divisor");
  assert.ok(stats.effectiveTargetFps > 47 && stats.effectiveTargetFps < 49);
  assert.ok(stats.fps > 44 && stats.fps < 58, `unexpected paced FPS: ${stats.fps}`);
  assert.ok(stats.renderIntervalP50 > 20 && stats.renderIntervalP50 < 22);
  // Camera smoothing must remain time-based when the compositor misses frames;
  // a fixed nominal step caused visible slow/fast pulsing.
  renderer.render(base + 120 * (1000 / 144) + 55.5);
  const afterStall = renderer.getPerformanceStats();
  assert.ok(afterStall.cameraRawDtMs > 40, "test did not create a long raw frame gap");
  assert.ok(afterStall.cameraStepMs > 40 && afterStall.cameraStepMs <= 50.1, "camera did not use the bounded real frame duration");
  renderer.destroy();
}

// Countdown snapshots have constant race time but a monotonic simulation clock.
// All of them must enter the interpolation buffer instead of freezing on the first.
{
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track);
  renderer.pushSnapshot({ tick: 0, simulationTime: 0, time: 0, countdown: 3.4, started: false, cars: [] });
  renderer.pushSnapshot({ tick: 2, simulationTime: 2 / 60, time: 0, countdown: 3.366, started: false, cars: [] });
  renderer.pushSnapshot({ tick: 4, simulationTime: 4 / 60, time: 0, countdown: 3.333, started: false, cars: [] });
  assert.equal(renderer.snapshotBuffer.length, 3);
  assert.ok(renderer.snapshotBuffer[2].time > renderer.snapshotBuffer[1].time);

  // A pending ResizeObserver RAF must not keep a destroyed renderer alive.
  renderer.resizeObserver.callback();
  assert.equal(rafCallbacks.size, 1);
  const staticCanvases = [renderer.trackLayer, renderer.minimapLayer, renderer.background];
  renderer.destroy();
  assert.equal(rafCallbacks.size, 0);
  assert.equal(renderer.snapshotBuffer.length, 0);
  assert.equal(renderer.track, null);
  assert.equal(renderer.canvas, null);
  assert.equal(mainCanvas.width, 1);
  assert.equal(mainCanvas.height, 1);
  for (const canvas of staticCanvases) {
    assert.equal(canvas.width, 1);
    assert.equal(canvas.height, 1);
  }
}

// Repeated races must explicitly release every backing store instead of waiting
// for Chromium's GPU/JS garbage collection.
for (let index = 0; index < 6; index += 1) {
  const mainCanvas = makeCanvas();
  const renderer = new RaceRenderer(mainCanvas, track);
  renderer.destroy();
  renderer.destroy(); // teardown is intentionally idempotent
  assert.equal(mainCanvas.width, 1);
  assert.equal(mainCanvas.height, 1);
}
assert.equal(rafCallbacks.size, 0);


// The backing-store budget applies even below one physical pixel per CSS pixel.
for (const [width, height] of [[2560, 1440], [3840, 2160], [7680, 4320], [40000, 100]]) {
  const canvas = makeCanvas(); canvas.getBoundingClientRect = () => ({ width, height });
  const renderer = new RaceRenderer(canvas, track);
  assert.ok(canvas.width * canvas.height <= 3_200_000, `pixel budget exceeded at ${width}x${height}`);
  renderer.destroy();
}

// Jitter expands the buffer within its bound; presentation never rewinds. A
// host clock stall must not leave the all-time minimum clock estimate in use.
{
  const original = Object.getOwnPropertyDescriptor(globalThis, "performance");
  let now = 1000;
  Object.defineProperty(globalThis, "performance", { configurable: true, value: { now: () => now, timeOrigin: 0 } });
  const renderer = new RaceRenderer(makeCanvas(), track, { networkRenderDelay: 0.06, maxExtrapolation: 0.25 });
  let lastTarget = -Infinity;
  const frame = (tick, time) => ({ tick, simulationTime: time, time, cars: [], started: true, countdown: 0 });
  for (let index = 0; index < 80; index++) {
    now = 1000 + index * 1000 / 30 + (index % 4 === 0 ? 20 : 0);
    renderer.pushSnapshot(frame(index * 2, index / 30)); renderer.render(now);
    assert.ok(renderer.playbackTargetTime >= lastTarget);
    lastTarget = renderer.playbackTargetTime;
  }
  assert.ok(renderer.networkRenderDelay > 0.065 && renderer.networkRenderDelay <= 0.18);
  renderer.setNetworkTiming({ clockOffset: 1, rttMs: 80 });
  now += 3000;
  renderer.pushSnapshot(frame(162, 2.7));
  assert.equal(renderer.networkTiming, null);
  assert.ok(renderer.playbackClockOffset > 3);
  renderer.destroy();
  Object.defineProperty(globalThis, "performance", original);
}

// Exercise actual pong timing -> renderer clocks. A synchronized host clock
// excludes delivery time; a 60 ms jitter buffer alone cannot cover that age.
{
  const originalPerformance=Object.getOwnPropertyDescriptor(globalThis,'performance');
  const originalGame=globalThis.game;
  let now=1000;
  Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>now,timeOrigin:0}});
  const {RaceNetwork}=await import('../scripts/network.js');
  const {PROTOCOL_VERSION}=await import('../scripts/constants.js');
  const profiles=[... [10,80,160,200,260].map(rtt=>({rtt,down:rtt/2})),{rtt:160,down:140},{rtt:160,down:20}];
  const metrics=[];
  for(const fps of [60,144])for(const profile of profiles) {
    let receive;
    globalThis.game={user:{id:'player'},socket:{on:(_,handler)=>receive=handler,off:()=>{},emit:()=>{}}};
    window.setInterval=()=>1;window.clearInterval=()=>{};
    const network=new RaceNetwork();network.initialize();
    network.lobby={id:'timing-lobby',hostId:'host',hostEpoch:0};
    network.activeRace={raceId:'timing-race',phase:'race',hostId:'host'};
    const renderer=new RaceRenderer(makeCanvas(),track,{networkRenderDelay:.06,enableLocalPrediction:false});
    network.on('timing',timing=>renderer.setNetworkTiming(timing));
    let nextSource=0,nextRender=0,measured=0,extrapolated=0,lastTarget=-Infinity;
    for(let ms=0;ms<=6000;ms++) {
      now=1000+ms;
      while(nextSource*1000/30+profile.down<=ms+1e-6) {
        const time=nextSource/30;
        renderer.pushSnapshot({tick:nextSource*2,simulationTime:time,time,cars:[],started:true,countdown:0});
        nextSource++;
      }
      if(ms===250) {
        const nonce='timing-'+fps+'-'+profile.down+'-'+profile.rtt;
        network.pendingProbes.set(nonce,now-profile.rtt);
        receive({id:nonce,type:'race-pong',protocolVersion:PROTOCOL_VERSION,senderId:'host',targetId:'player',hostEpoch:0,
          lobbyId:'timing-lobby',raceId:'timing-race',nonce,simulationTime:(ms-profile.down)/1000});
        assert.ok(network.timing,'actual pong was not accepted');
      }
      if(ms+1e-6>=nextRender) {
        nextRender+=1000/fps;
        renderer.render(now);
        if(renderer.playbackTargetTime!==null) {
          assert.ok(renderer.playbackTargetTime>=lastTarget,'timing update rewound the renderer');
          lastTarget=renderer.playbackTargetTime;
        }
        if(ms>=3000){measured++;if(renderer.presentationExtrapolated)extrapolated++;}
      }
    }
    const fraction=extrapolated/measured;
    assert.ok(fraction<.02,`stable RTT ${profile.rtt}, downlink ${profile.down}, ${fps} Hz extrapolated ${fraction*100}%`);
    assert.ok(renderer.getPerformanceStats().totalRenderDelayMs>=profile.rtt/2+59,'delivery delay was omitted from telemetry');
    metrics.push({fps,rttMs:profile.rtt,downlinkMs:profile.down,extrapolationPercent:+(fraction*100).toFixed(2)});
    renderer.destroy();network.destroy();
  }
  console.log('timing-renderer-matrix: '+JSON.stringify(metrics));
  globalThis.game=originalGame;
  delete window.setInterval;delete window.clearInterval;
  Object.defineProperty(globalThis,'performance',originalPerformance);
}

// One-way input loss hands control to authority's temporary bot. Show its
// buffered motion at display cadence, then smoothly resume local prediction.
for(const fps of [60,144]) {
  const originalPerformance=Object.getOwnPropertyDescriptor(globalThis,'performance');
  let now=1000;
  Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>now,timeOrigin:0}});
  const {buildRaceCarMeta,neutralInput}=await import('../scripts/physics.js');
  const {cloneDefaultBuild}=await import('../scripts/catalog.js');
  const meta=buildRaceCarMeta({id:'handover',build:cloneDefaultBuild()});
  const renderer=new RaceRenderer(makeCanvas(),track,{localCarId:meta.id,networkRenderDelay:.06});
  renderer.setNetworkTiming({clockOffset:1,rttMs:160});
  renderer.setLocalInput({...neutralInput(),throttle:1,steer:-1},1);
  let nextSource=0,nextRender=0,previous=null,maxStep=0,intermediateMoves=0,wasAutopilot=false;
  for(let ms=0;ms<=5000;ms++) {
    now=1000+ms;
    while(nextSource*1000/30+80<=ms+1e-6) {
      const time=nextSource/30,autopilot=time>=1&&time<3;
      const car={...meta,x:track.start.x+300*time,y:track.start.y,vx:300,vy:0,angle:0,angularVelocity:0,
        health:meta.maxHealth,charge:meta.maxCharge,heat:0,lap:0,pitState:'track',surfaceType:'road',surfaceSeverity:0,
        steeringPosition:0,driftAmount:0,temporaryAutopilot:autopilot,inputSequence:time>=3?2:0};
      renderer.pushSnapshot({tick:nextSource*2,simulationTime:time,time,cars:[car],started:true,countdown:0,laps:3});
      nextSource++;
    }
    if(ms===2950)renderer.setLocalInput({...neutralInput(),throttle:1},2);
    if(ms+1e-6<nextRender)continue;
    nextRender+=1000/fps;renderer.render(now);
    if(renderer.lastDrawAt!==now)continue;
    const displayed=renderer.predictor.displayedState,source=renderer.currentSnapshot?.cars[0];
    if(!displayed)continue;
    if(source.temporaryAutopilot) {
      wasAutopilot=true;
      assert.equal(renderer.predictionBlocked,true);
      assert.equal(renderer.predictionState.angle,0,'driver command rotated authority autopilot in replay');
      assert.equal(renderer.predictor.horizon,0);
      if(ms>1600&&ms<2900&&previous&&displayed.x>previous.x+.01)intermediateMoves++;
    }
    if(previous&&ms>500)maxStep=Math.max(maxStep,Math.hypot(displayed.x-previous.x,displayed.y-previous.y));
    previous={...displayed};
  }
  assert.ok(wasAutopilot);
  assert.ok(intermediateMoves>Math.min(fps,60)*.8,'autopilot was displayed only on snapshot arrivals');
  assert.equal(renderer.predictionBlocked,false,'manual prediction did not return');
  assert.ok(maxStep<22,`handover snapped at ${fps} Hz: ${maxStep}`);
  renderer.destroy();Object.defineProperty(globalThis,'performance',originalPerformance);
}

// A crowded grid must keep the driver's label (or the spectator's leader),
// rather than painting twelve unreadable names on top of one another. Inspect
// the actual canvas draw calls, including a long name at the minimum UI width.
for (const localCarId of ["target", null]) {
  const previousDpr = window.devicePixelRatio;
  window.devicePixelRatio = 1;
  let cssWidth = 360;
  const canvas = makeCanvas();
  canvas.getBoundingClientRect = () => ({ width: cssWidth, height: 600 });
  const context = makeContext(), draws = [];
  context.drawImage = (image, ...position) => draws.push({ image, position });
  canvas.getContext = () => context;
  const renderer = new RaceRenderer(canvas, track, { localCarId });
  const cars = Array.from({ length: 12 }, (_, i) => ({
    id: i === 11 ? "target" : "rival-" + i, name: i === 11 ? "Очень длинное имя кристаллического болида 🚗" : "Соперник " + i,
    place: i === 11 ? 1 : i + 2, x: track.start.x, y: track.start.y,
    vx: 0, vy: 0, angle: 0, health: 100, maxHealth: 100, charge: 100, maxCharge: 100,
    heat: 0, lap: 0, progress: 0, color: "#fff", pitState: "track", surfaceSeverity: 0
  }));
  const snapshot = { cars, tick: 1, time: 1, simulationTime: 1, started: true, countdown: 0, laps: 3 };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  renderer.render(performance.now() + 100);
  const labels = new Set([...renderer.labelCache.values()].map(sprite => sprite.canvas));
  const labelDraws = draws.filter(draw => labels.has(draw.image));
  const target = [...renderer.labelCache].find(([key]) => key.includes(":target:"))?.[1];
  assert.equal(labelDraws.length, 1, "overlapping rival names were painted");
  assert.equal(labelDraws[0].image, target.canvas, "crowding hid the priority car's label");
  assert.ok(target.canvas.width < canvas.width / 2, "long name covered most of the narrow race view");
  assert.equal(renderer.getPerformanceStats().visibleLabels, 1);
  assert.equal(renderer.minimapLayer.width, 128);
  cssWidth = 760; renderer.resize();
  assert.equal(renderer.minimapLayer.width, 172);
  cssWidth = 1040; renderer.resize();
  assert.equal(renderer.minimapLayer.width, 218);
  renderer.destroy();
  window.devicePixelRatio = previousDpr;
}

// In a narrow chase view, fixed look-ahead places the driver near the bottom.
// Its body and priority name must stay clear of the new bottom-corner panels.
{
  const {buildRaceCarMeta}=await import('../scripts/physics.js');
  const {cloneDefaultBuild}=await import('../scripts/catalog.js');
  const previousDpr=window.devicePixelRatio;window.devicePixelRatio=1;
  const canvas=makeCanvas(),context=makeContext(),draws=[];
  canvas.getBoundingClientRect=()=>({width:360,height:526});
  context.drawImage=(image,...position)=>draws.push({image,position});canvas.getContext=()=>context;
  const renderer=new RaceRenderer(canvas,track,{localCarId:'driver',cameraMode:'chase'});
  const angle=Math.atan2(track.start.ty,track.start.tx);
  const meta=buildRaceCarMeta({id:'driver',name:'Аметист №7',build:cloneDefaultBuild()});
  const car={...meta,x:track.start.x,y:track.start.y,vx:Math.cos(angle)*600,vy:Math.sin(angle)*600,angle,place:1,lap:0,progress:0,
    health:meta.maxHealth,charge:meta.maxCharge,heat:0,pitState:'track'};
  const snapshot={cars:[car],tick:1,simulationTime:3,time:3,countdown:0,started:true,laps:3};
  renderer.camera.speed=600;renderer.setSimulationFrame(snapshot,snapshot,0);renderer.render(performance.now()+100);
  const label=[...renderer.labelCache.values()][0],draw=draws.find(d=>d.image===label.canvas);
  const [x,y]=draw.position,regions=renderer.instruments.layout;
  for(const r of [regions.dial,regions.map])assert.equal(x<r.x+r.width&&x+label.canvas.width>r.x&&y<r.y+r.height&&y+label.canvas.height>r.y,false,
    'priority name was hidden under a corner instrument');
  assert.ok(180+meta.appearance.halfWidth*renderer.camera.zoom<regions.dial.x,'dial covers the controlled chassis');
  renderer.destroy();window.devicePixelRatio=previousDpr;
}

// HUD telemetry stays truthful, bounded and allocation-free after resize. A
// moving/boosting/overheated car must not rebuild dial ticks every frame.
{
  const { RaceInstruments, raceHudLayout } = await import('../scripts/rendering/race-instruments.js');
  const intersects = (a,b) => a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && a.y+a.height > b.y;
  for (const [width,height] of [[1040,646],[760,526],[600,526],[540,526],[480,526],[360,526],[360,300],[1040,300]]) {
    const layout = raceHudLayout(width,height);
    for (const region of [layout.dial,layout.map,layout.timing,layout.standing,layout.status]) {
      assert.ok(region.x>=0 && region.y>=0 && region.x+region.width<=width && region.y+region.height<=height,
        `HUD region escaped ${width}x${height}`);
    }
    for (const [a,b] of [[layout.timing,layout.standing],[layout.dial,layout.map],[layout.dial,layout.status],
      [layout.map,layout.status],[layout.timing,layout.dial],[layout.standing,layout.dial]]) {
      assert.equal(intersects(a,b),false,`HUD regions overlap at ${width}x${height}`);
    }
    const countdown = RaceInstruments.finishCountdownRect(layout);
    if (countdown) {
      assert.ok(countdown.x>=0 && countdown.y>=0 && countdown.x+countdown.width<=width && countdown.y+countdown.height<=height,
        `finish countdown escaped ${width}x${height}`);
      for (const region of [layout.timing,layout.standing,layout.dial,layout.map,layout.status]) {
        assert.equal(intersects(countdown,region),false,`finish countdown overlapped HUD at ${width}x${height}`);
      }
    }
    assert.ok(layout.map.y+layout.map.height<=height-42,'minimap covers help control');
  }
  const hud = new RaceInstruments(), context = makeContext(), texts=[];
  context.fillText = (...args) => texts.push(args);
  const car = {id:'hud-car',vx:600,vy:0,angle:0,place:2,lap:1,currentLapTime:59.999,bestLapTime:null,lastLapTime:62.5,
    charge:70,maxCharge:100,health:22,maxHealth:100,heat:130,overheated:true,pitStopsCompleted:0,pitStopsRequired:1};
  const race = {time:62,cars:[car,car,car],laps:3};
  hud.resize(1040,646,1.5);
  const plate=hud.backplate, canvases=createdCanvasCount, before=structuredClone(car);
  hud.draw(context,car,race,'Критические повреждения · заезжайте в пит');
  const values=texts.map(t=>t[0]);
  assert.ok(values.includes('124'),'speed does not reflect motion in km/h');
  assert.ok(values.includes('1:00.00'),'lap time carry was lost in the new instruments');
  assert.ok(values.includes('1:02.50'),'last lap time disappeared');
  assert.ok(values.includes('—'),'unknown best lap became a fabricated zero');
  assert.ok(values.includes('70%') && values.includes('22%') && values.includes('100%'),'resource ratios must clamp to percentages');
  assert.ok(values.includes('КРУГ 2 / 3') && values.includes('ПИТ 0 / 1'));
  assert.deepEqual(car,before,'painting modified authority telemetry');
  for(let i=0;i<120;i++)hud.draw(context,{...car,vx:i*8,heat:i,charge:i,boost:!!(i%2)},race,'');
  assert.equal(hud.staticBuilds,1); assert.equal(hud.backplate,plate); assert.equal(createdCanvasCount,canvases);
  assert.ok(plate.width*plate.height*4<500_000,'dial exceeded its fixed backing-store budget');
  texts.length=0;
  hud.draw(context,{...car,vx:-50,overheated:false},race,'',true);
  assert.ok(texts.some(t=>t[0]==='НАЗАД')); assert.ok(texts.some(t=>t[0]==='НАБЛЮДЕНИЕ · ВРЕМЯ'));
  hud.resize(360,300,1); assert.equal(hud.layout.short,true);
  texts.length=0;
  hud.draw(context,{...car,vx:50,boost:true,overheated:false},{...race,finishCountdown:9.2,finished:false},'');
  assert.ok(texts.some(t=>t[0]==='КМ/Ч · ФОРСАЖ'),'short-window HUD hid active boost');
  assert.ok(texts.some(t=>String(t[0]).includes('ФИНИШ ЧЕРЕЗ 10 С')),'narrow HUD dropped status fallback countdown');
  hud.resize(360,300,1); assert.equal(hud.staticBuilds,2);
  hud.destroy(); hud.destroy(); assert.equal(plate.width*plate.height,1);
}

// RaceRenderer renders post-finish countdown banner and missed-sector warning in HUD.
{
  const canvas = makeCanvas();
  const drawnTexts = [];
  const baseContext = makeContext();
  baseContext.fillText = (...args) => drawnTexts.push(String(args[0] ?? ""));
  canvas.getContext = () => baseContext;
  canvas.getBoundingClientRect = () => ({ width: 1040, height: 646 });
  const renderer = new RaceRenderer(canvas, track, { localCarId: "driver", enableLocalPrediction: false });
  const { buildRaceCarMeta } = await import("../scripts/physics.js");
  const { cloneDefaultBuild } = await import("../scripts/catalog.js");
  const meta = buildRaceCarMeta({ id: "driver", name: "Driver", build: cloneDefaultBuild() });
  const car = {
    ...meta, x: track.start.x, y: track.start.y, angle: 0, vx: 100, vy: 0,
    place: 1, lap: 0, progress: 0, health: meta.maxHealth, charge: meta.maxCharge, heat: 0,
    pitState: "track", missedSector: true
  };
  const snapshot = {
    cars: [car], tick: 10, simulationTime: 10, time: 10, countdown: 0,
    started: true, finished: false, finishCountdown: 14.2, laps: 3, requiredPitStops: 0, finishOrder: []
  };
  renderer.setSimulationFrame(snapshot, snapshot, 0);
  renderer.render(performance.now() + 200);
  assert.ok(drawnTexts.some((text) => text === "ФИНИШ ЧЕРЕЗ 15 С"), "post-finish countdown text missing from HUD");
  assert.ok(drawnTexts.some((text) => text === "Сектор не засчитан — пройдите круг полностью"),
    "missed sector warning text missing from HUD");
  renderer.destroy();
}

console.log("renderer-tests: ok");
