import assert from "node:assert/strict";
import { RaceNetwork } from "../scripts/network.js";
import { RaceSimulation, neutralInput } from "../scripts/physics.js";
import { cloneDefaultBuild } from "../scripts/catalog.js";
import { generateTrack } from "../scripts/track.js";

let clock = 10000, nextTimer = 1;
const timers = new Map(), listeners = [], sent = [];
const wireDelay = new Map();
Object.defineProperty(globalThis, "performance", { configurable: true, value: { now: () => clock, timeOrigin: 0 } });
const users = new Map([
  ["host", { id: "host", name: "Host", isGM: true, active: true }],
  ["player", { id: "player", name: "Player", isGM: false, active: true }],
  ["observer", { id: "observer", name: "Observer", isGM: false, active: true }]
]);
const as = (id, fn) => { const before = game.user; game.user = users.get(id); try { return fn(); } finally { game.user = before; } };
globalThis.setTimeout = (fn, delay) => { const id = nextTimer++; timers.set(id, { at: clock + delay, fn, owner: game.user.id }); return id; };
globalThis.clearTimeout = id => timers.delete(id);
const advance = ms => {
  const until = clock + ms;
  for (;;) {
    const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    timers.delete(next[0]); clock = next[1].at; as(next[1].owner, next[1].fn);
  }
  clock = until;
};
globalThis.window = { setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout, addEventListener() {} };
globalThis.document = { hidden: false, activeElement: null };
globalThis.HTMLElement = class {};
globalThis.HTMLInputElement = class {};
globalThis.HTMLSelectElement = class {};
globalThis.HTMLFormElement = class {};
globalThis.Hooks = { on: () => 1, off() {} };
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
class MockApp {
  constructor() { this.rendered = false; this.element = null; this.renderCalls = 0; }
  render() { this.rendered = true; this.renderCalls++; return Promise.resolve(this); }
  async _onRender() {} async _preClose() {} async _onClose() {}
}
globalThis.foundry = {
  utils: { deepClone: structuredClone, mergeObject: (a, b) => ({ ...structuredClone(a), ...structuredClone(b) }) },
  applications: { api: { ApplicationV2: MockApp, HandlebarsApplicationMixin: a => a, DialogV2: { confirm: async () => true } } }
};
const settingsState = new Map();
globalThis.game = {
  user: users.get("host"), users,
  settings: { get: (_m, key) => settingsState.get(key) ?? ({ build: {}, cameraMode: "overview", soundEnabled: false })[key],
    set: async (_m, key, value) => settingsState.set(key, structuredClone(value)) },
  socket: {
    on(_name, fn) { listeners.push({ owner: game.user.id, fn }); },
    off(_name, fn) { const index = listeners.findIndex(x => x.fn === fn); if (index >= 0) listeners.splice(index, 1); },
    emit(_name, message) {
      sent.push(structuredClone(message));
      const deliver = () => {
        for (const listener of [...listeners]) as(listener.owner, () => listener.fn(structuredClone(message)));
      };
      if (wireDelay.has(message.type)) setTimeout(deliver, wireDelay.get(message.type));
      else deliver();
    }
  }
};
const { BigRacesApp } = await import("../scripts/app/racing-app.js");
const { RaceRuntime } = await import("../scripts/app/race-runtime.js");
const { RaceInput } = await import("../scripts/app/race-input.js");
const makeNetwork = id => as(id, () => { const n = new RaceNetwork(); n.initialize(); return n; });
const setup = () => {
  listeners.length = 0; sent.length = 0; timers.clear(); clock += 1000;
  wireDelay.clear();
  const host = makeNetwork("host"), player = makeNetwork("player");
  let hostStarts = 0;
  host.on("start", () => hostStarts++);
  as("host", () => host.createLobby({ build: cloneDefaultBuild(), config: { seed: 88201, bots: 0 } }));
  as("player", () => player.join(cloneDefaultBuild()));
  as("host", () => host.startRace(Object.values(host.lobby.participants).map(p => ({ id: "car-" + p.userId, userId: p.userId, build: p.build, name: p.userName }))));
  assert.equal(hostStarts, 1, "the first local race-init did not start the host runtime");
  return { host, player };
};

// The sole GM can discover and explicitly abort an orphaned race after reload.
{
  const { host, player } = setup();
  const raceId = player.raceId;
  as("host", () => host.destroy());
  const reloaded = makeNetwork("host");
  wireDelay.set("session-offer", 120);
  as("host", () => reloaded.requestState());
  advance(1);
  as("host", () => reloaded.requestState());
  advance(119);
  assert.equal(reloaded.lobby.id, player.lobby.id);
  assert.equal(reloaded.hostOffline, true);
  assert.equal(as("host", () => reloaded.isHost), false, "discovery started an authority without a simulation");
  assert.equal(as("player", () => player.recoverOrphanedSession()), false);
  assert.equal(as("host", () => reloaded.recoverOrphanedSession()), true);
  assert.equal(player.raceId, null);
  assert.equal(reloaded.raceId, null);
  assert.equal(player.lobby.phase, "lobby");
  assert.equal(player.lobby.hostEpoch, reloaded.lobby.hostEpoch);
  assert.ok(sent.some(m => m.type === "host-claim" && m.abortedRaceId === raceId));
  reloaded.destroy(); player.destroy();
}

// Rapid key changes coalesce to the latest state within 8 ms, including release.
{
  const { host, player } = setup();
  const received = [];
  host.on("input", message => received.push(message));
  const input = new RaceInput({ getLocalCarId: () => "car-player", getSnapshot: () => null,
    isRaceActive: () => true, onInput: (value, sequence) => as("player", () => player.sendInput("car-player", value, sequence)) });
  as("player", () => { input.keys.add("KeyW"); input.dispatch(undefined, { force: true }); });
  advance(1);
  as("player", () => { input.keys.add("KeyD"); input.dispatch(undefined, { force: true }); });
  assert.equal(received.length, 1);
  advance(7);
  assert.equal(received.at(-1).input.steer, 1);
  assert.equal(received.at(-1).sequence, 2);
  advance(1);
  as("player", () => input.neutralize());
  advance(7);
  assert.deepEqual(received.at(-1).input, neutralInput());
  // Reordered commands cannot replace a newer release, and stop cancels timers.
  as("player", () => player.sendInput("car-player", { throttle: 1 }, 1));
  advance(8);
  assert.deepEqual(received.at(-1).input, neutralInput());
  as("player", () => player.sendInput("car-player", { throttle: 1 }, 4));
  advance(1);
  as("player", () => player.sendInput("car-player", { steer: 1 }, 5));
  const before = received.length;
  as("host", () => host.stopRace()); advance(20);
  assert.equal(received.length, before);
  host.destroy(); player.destroy();
}

// Runtime events are scoped to a chosen race. Practice and unopened observers
// survive start/snapshot/results/stop from another group in the same world.
{
  const { host, player } = setup();
  const observer = makeNetwork("observer");
  const app = as("observer", () => new BigRacesApp(observer));
  as("observer", () => observer.requestState());
  for (const fn of observer.handlers.start) as("observer", () => fn(host.activeRace));
  assert.equal(app.screen, "garage");
  assert.equal(app.rendered, false);
  app.runtime.start({ host: false, practice: true, raceId: "practice", config: {}, entries: [] });
  app._screen = "race";
  const localSnapshot = { sentinel: true };
  app.runtime.currentSimulationSnapshot = localSnapshot;
  for (const [event, data] of [["start", host.activeRace], ["snapshot", {}], ["results", {}], ["stop", {}]]) {
    for (const fn of observer.handlers[event]) as("observer", () => fn(data));
  }
  assert.equal(app.runtime.currentRaceId, "practice");
  assert.equal(app.runtime.currentSimulationSnapshot, localSnapshot);
  assert.equal(app.screen, "race");
  app.shutdown(); host.destroy(); player.destroy(); observer.destroy();
}

// A participant editing the garage is not navigated away by someone joining.
{
  const { host, player } = setup();
  as("host", () => host.stopRace());
  const app = as("player", () => new BigRacesApp(player));
  app.rendered = true;
  app.garage.build.name = "Черновик";
  for (const fn of player.handlers.lobby) as("player", () => fn(player.lobby));
  assert.equal(app.screen, "garage");
  assert.equal(app.garage.build.name, "Черновик");
  assert.equal(app.renderCalls, 0);
  app.shutdown(); host.destroy(); player.destroy();
}

// A worker frame must go straight to the socket for the active host, and never
// for practice. Exercise the real message handler instead of matching its text.
{
  let worker;
  globalThis.Worker = class {
    constructor() { worker = this; this.handlers = new Map(); }
    addEventListener(type, fn) { this.handlers.set(type, fn); }
    removeEventListener(type) { this.handlers.delete(type); }
    postMessage() {} terminate() {}
  };
  const frames = [];
  const network = { isHost: true, sendSnapshot: (snapshot, timing) => frames.push({ snapshot, timing }) };
  const runtime = new RaceRuntime({ network, isRaceActive: () => true, onFinished() {} });
  const entries = [{ id: "car", userId: "host", build: cloneDefaultBuild() }];
  for (const practice of [false, true]) {
    runtime.start({ entries, host: true, practice, raceId: "runtime", config: {} });
    const snapshot = new RaceSimulation({ track: generateTrack(88201, 2), entries }).snapshot();
    worker.handlers.get("message")({ data: { type: "snapshot", raceId: "runtime", snapshot, generatedAt: clock } });
    assert.equal(frames.length, 1);
  }
  network.isHost = false;
  runtime.practice = false;
  worker.handlers.get("message")({ data: { type: "snapshot", raceId: "runtime", snapshot: frames[0].snapshot, generatedAt: clock } });
  assert.equal(frames.length, 1, "former host kept publishing authoritative frames");
  runtime.destroy(); delete globalThis.Worker;
}

// Probe timestamps are local monotonic times; the midpoint maps simulation time
// correctly without assuming that two computers share an epoch or wall clock.
{
  const { host, player } = setup();
  wireDelay.set("race-ping", 100); wireDelay.set("race-pong", 100);
  const simulation = new RaceSimulation({ track: generateTrack(88201, 2), entries: host.activeRace.entries });
  const snapshot = simulation.snapshot(); snapshot.simulationTime = 7;
  const sentAt = clock;
  as("host", () => host.sendSnapshot(snapshot));
  advance(200);
  assert.equal(player.timing.rttMs, 200);
  assert.ok(Math.abs(player.timing.clockOffset - (sentAt / 1000 - 7)) < 1e-8);
  host.destroy(); player.destroy();
}


// Delayed control/state packets must not rewind a newer race or resurrect one
// that the GM has already stopped. Lobby revisions also order configuration.
{
  const { host, player } = setup();
  const firstInit = structuredClone(sent.find(m => m.type === "race-init"));
  as("player", () => player.requestState());
  const staleState = structuredClone(sent.find(m => m.type === "race-state" && m.targetId === "player"));
  const staleLobby = structuredClone(sent.find(m => m.type === "lobby-state"));
  const simulation = new RaceSimulation({ track: generateTrack(88201, 2), entries: host.activeRace.entries });
  const snapshot = simulation.snapshot(); snapshot.tick = 120; snapshot.simulationTime = 2;
  as("host", () => host.sendSnapshot(snapshot));
  const lastTick = player.lastSnapshot.tick;
  as("host", () => game.socket.emit("test", { ...staleState, id: "late-state-before-stop" }));
  assert.equal(player.lastSnapshot.tick, lastTick);
  as("host", () => host.stopRace());
  const revision = player.lobby.revision;
  for (const [i, message] of [firstInit, staleState, staleLobby].entries()) {
    as("host", () => game.socket.emit("test", { ...message, id: "retired-message-" + i }));
  }
  assert.equal(player.raceId, null);
  assert.equal(player.lobby.phase, "lobby");
  assert.equal(player.lobby.revision, revision);
  as("host", () => host.closeLobby());
  as("host", () => game.socket.emit("test", { ...staleLobby, id: "closed-lobby-state" }));
  assert.equal(player.lobby, null);
  host.destroy(); player.destroy();
}

// A reloading player still restores when a full race-state reply overtakes the
// lobby metadata. Late race-init must not remount the newly restored runtime.
{
  const { host, player } = setup();
  const simulation = new RaceSimulation({ track: generateTrack(88201, 2), entries: host.activeRace.entries });
  const snapshot = simulation.snapshot(); snapshot.tick = 2;
  as("host", () => host.sendSnapshot(snapshot));
  const init = structuredClone(sent.find(m => m.type === "race-init"));
  player.destroy();
  const returning = makeNetwork("player");
  const app = as("player", () => new BigRacesApp(returning));
  wireDelay.set("lobby-state", 120);
  as("player", () => returning.requestState());
  assert.equal(returning.raceId, null, "state was accepted without known lobby authority");
  advance(120);
  assert.equal(returning.raceId, host.raceId);
  assert.equal(returning.lastSnapshot.tick, 2);
  assert.equal(app.runtime.localCarId, "car-player");
  assert.equal(app.screen, "race");
  const renders = app.renderCalls;
  as("host", () => game.socket.emit("test", { ...init, id: "late-init-after-restore" }));
  assert.equal(app.renderCalls, renders);
  app.shutdown(); host.destroy(); returning.destroy();
}

// Leaving is a persistent choice while the user browses Garage/Lobby. Only an
// explicit Resume action may bring the same retired driver back as a spectator.
{
  const { host, player } = setup();
  const beforeUser = game.user;
  game.user = users.get("player");
  const simulation = new RaceSimulation({ track: generateTrack(88201, 2), entries: host.activeRace.entries });
  host.on("leaveRace", message => { simulation.handToBot(message.carId); host.sendSnapshot(simulation.snapshot()); });
  const app = new BigRacesApp(player);
  app.element = { querySelector: () => null, addEventListener() {}, contains: () => true };
  for (const fn of player.handlers.start) fn(player.activeRace);
  await app._onRender({}, {});
  const click = async action => {
    BigRacesApp.DEFAULT_OPTIONS.actions[action].call(app, { preventDefault() {} });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  };
  const raceId = player.raceId;
  await click("abandon-race");
  assert.equal(app.dismissedRaceId, raceId);
  assert.equal(app.screen, "lobby");
  await click("show-garage");
  advance(300);
  await click("show-lobby");
  assert.equal(app.screen, "lobby", "a state reply reopened a race the user left");
  advance(300);
  await click("resume-race");
  assert.equal(app.screen, "race");
  assert.equal(app.runtime.localCarId, null, "resuming an abandoned car restored manual ownership");
  app.shutdown(); host.destroy(); player.destroy(); game.user = beforeUser;
}

// A player's F5 keeps the race ID but must retire its old input namespace.
// Late input/ready/claim packets cannot poison the new small sequence numbers.
{
  const {host,player}=setup(),assignments=[];
  const simulation=new RaceSimulation({track:generateTrack(88201,2),entries:host.activeRace.entries});
  host.on('input',m=>simulation.setInput(m.carId,m.input,m.sequence));
  let claims=0;
  host.on('claimControl',m=>{claims++;simulation.claimControl(m.carId);});
  player.on('controlAssignment',m=>assignments.push(m));
  as('player',()=>player.beginControlSession('car-player'));
  as('player',()=>player.requestControlAssignment());
  assert.equal(claims,1,'assignment was confirmed before establishing the host input window');
  assert.equal(assignments.length,1);
  as('player',()=>player.sendInput('car-player',{throttle:1,steer:1},500));advance(20);
  const oldInput=structuredClone(sent.findLast(m=>m.type==='race-input'));
  const oldReady=structuredClone(sent.findLast(m=>m.type==='race-ready'));
  const car=simulation.cars.find(c=>c.id==='car-player');
  assert.equal(car.lastInputSequence,500);
  player.destroy();advance(300);
  const reloaded=makeNetwork('player');
  as('player',()=>reloaded.requestState());
  assert.equal(claims,1,'state discovery implicitly reclaimed the car');
  as('player',()=>reloaded.beginControlSession('car-player'));
  as('player',()=>reloaded.requestControlAssignment());
  assert.equal(claims,2);
  as('player',()=>reloaded.sendInput('car-player',{throttle:1,steer:-1},1));advance(20);
  const freshInput=sent.findLast(m=>m.type==='race-input');
  assert.notEqual(freshInput.controlSession,oldInput.controlSession);
  assert.equal(car.lastInputSequence,1);
  as('player',()=>game.socket.emit('test',{...oldInput,id:'late-prior-input',sequence:501}));
  advance(300);
  as('player',()=>game.socket.emit('test',{...oldReady,id:'late-prior-ready'}));
  as('player',()=>game.socket.emit('test',{...oldReady,type:'claim-control',id:'late-prior-claim'}));
  as('player',()=>reloaded.sendInput('car-player',{throttle:.3,steer:-.5},2));advance(20);
  assert.equal(car.lastInputSequence,2,'prior connection poisoned the new input sequence');
  assert.equal(car.currentInput.steer,-.5);
  assert.equal(claims,2,'retired control claim reopened the host sequence');
  advance(300);
  as('player',()=>reloaded.requestControlAssignment());
  assert.equal(claims,2,'duplicate current assignment reset live control');
  assert.equal(car.lastInputSequence,2);
  // A delayed assignment for the old namespace cannot confirm a new runtime.
  let confirmed=0;reloaded.on('controlAssignment',()=>confirmed++);
  const priorAssignment=sent.find(m=>m.type==='control-assignment'&&m.controlSession===oldInput.controlSession);
  as('host',()=>game.socket.emit('test',{...priorAssignment,id:'late-prior-assignment'}));
  assert.equal(confirmed,0);
  host.destroy();reloaded.destroy();
}

// A resumed race-state may precede the replacement host metadata. Existing
// lobby knowledge must not make that reply disappear permanently.
for(const claimFirst of [false,true]) {
  const {host,player}=setup(),previous=player.raceId;
  const lobby={...host.lobby,hostEpoch:1,hostInstanceId:'replacement-instance',hostClaimedAt:1,hostClaimId:'replacement'};
  const race={...host.activeRace,raceId:'replacement-race',hostInstanceId:lobby.hostInstanceId};
  const meta={senderId:'host',sentAt:Date.now(),protocolVersion:race.protocolVersion,hostEpoch:1,hostInstanceId:lobby.hostInstanceId};
  as('host',()=>game.socket.emit('test',{...meta,type:'race-state',id:'resumed-state-first',targetId:'player',lobbyId:lobby.id,race,frame:null,results:null}));
  assert.equal(player.raceId,previous,'unconfirmed ownership was accepted');
  if(claimFirst)as('host',()=>game.socket.emit('test',{...meta,type:'host-claim',id:'resumed-claim-later',lobby,abortRace:true,abortedRaceId:previous}));
  as('host',()=>game.socket.emit('test',{...meta,type:'lobby-state',id:'resumed-owner-later',lobby}));
  assert.equal(player.raceId,race.raceId,'replacement state was lost before its ownership metadata');
  assert.equal(player.pendingRaceState,null);
  host.destroy();player.destroy();
}

// The same GM account in two tabs must have exactly one simulation owner.
// A secondary tab spectates rather than starting a competing Worker.
{
  const previousWorker=globalThis.Worker;let liveWorkers=0;
  globalThis.Worker=class {
    constructor(){liveWorkers++;this.alive=true;}
    addEventListener(){}removeEventListener(){}postMessage(){}
    terminate(){if(this.alive){liveWorkers--;this.alive=false;}}
  };
  const {host,player}=setup(),duplicate=makeNetwork('host');
  const primaryApp=as('host',()=>new BigRacesApp(host));
  const secondaryApp=as('host',()=>new BigRacesApp(duplicate));
  as('host',()=>duplicate.requestState());
  assert.equal(as('host',()=>duplicate.isHost),false);
  assert.equal(secondaryApp.runtime.localCarId,null);
  const entries=host.activeRace.entries;
  as('host',()=>host.stopRace());as('host',()=>host.startRace(entries));
  assert.equal(liveWorkers,1,'a second GM tab forked the authoritative simulation');
  assert.equal(primaryApp.runtime.isHost,true);assert.equal(secondaryApp.runtime.isHost,false);
  assert.equal(secondaryApp.runtime.localCarId,null,'secondary GM tab claimed the primary driver');
  as('host',()=>host.stopRace());primaryApp.shutdown();secondaryApp.shutdown();
  host.destroy();duplicate.destroy();player.destroy();
  assert.equal(liveWorkers,0);
  if(previousWorker===undefined)delete globalThis.Worker;else globalThis.Worker=previousWorker;
}

// The object saved during a setting round-trip must remain the comparison and
// lobby baseline even when the current draft is edited before it completes.
{
  const { GarageController } = await import("../scripts/app/garage-controller.js");
  const originalSet = game.settings.set;
  let release, submitted;
  const gate = new Promise(resolve => { release = resolve; });
  game.settings.set = async (_module, key, value) => {
    submitted = value;
    await gate;
    settingsState.set(key, structuredClone(value));
  };
  const updates = [];
  const garage = new GarageController({ network: { participant: {}, updateBuild: b => updates.push(structuredClone(b)) } });
  garage.readFromForm = () => garage.build;
  garage.refreshPreview = () => {};
  const expected = structuredClone(garage.build);
  const save = garage.saveFromForm(null, false);
  garage.build.name = "Unsaved draft";
  garage.build.driver.name = "Unsaved driver";
  release();
  const saved = await save;
  assert.deepEqual(submitted, expected);
  assert.deepEqual(saved, expected);
  assert.deepEqual(garage.comparisonBuild, expected);
  assert.deepEqual(updates, [expected]);
  assert.equal(garage.build.name, "Unsaved draft", "completion discarded the newer form draft");
  assert.equal(garage.build.driver.name, "Unsaved driver");
  game.settings.set = originalSet;
}

// A delayed Leave/Stop answer belongs to the exact runtime that opened it.
for (const role of ["player", "host"]) for (const changed of ["currentRaceId", "localCarId"]) {
  const { host, player } = setup();
  const beforeUser = game.user;
  game.user = users.get(role);
  const network = role === "host" ? host : player;
  const app = new BigRacesApp(network);
  for (const fn of network.handlers.start) fn(network.activeRace);
  app.element = { querySelector: () => null, contains: () => true };
  await app._onRender({}, {});
  let answer;
  foundry.applications.api.DialogV2.confirm = () => new Promise(resolve => { answer = resolve; });
  const actions = sent.length;
  BigRacesApp.DEFAULT_OPTIONS.actions["abandon-race"].call(app, { preventDefault() {} });
  app.runtime[changed] = "replacement-" + changed;
  answer(true);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(app.screen, "race", "stale confirmation closed the replacement runtime");
  assert.equal(sent.slice(actions).some(m => ["leave-race", "stop-race"].includes(m.type)), false);
  app.shutdown(); host.destroy(); player.destroy(); game.user = beforeUser;
  foundry.applications.api.DialogV2.confirm = async () => true;
}

// Foundry serializes a render queued by stopRace behind close(). The close
// lifecycle must fence synchronous stop/lobby handlers before either can queue
// a forced reopen. A player's close also suppresses unsolicited state replies.
for(const role of ['host','player']) {
  const {host,player}=setup(),beforeUser=game.user;game.user=users.get(role);
  const network=role==='host'?host:player,app=new BigRacesApp(network);
  for(const fn of network.handlers.start)fn(network.activeRace);
  app.rendered=true;const count=app.renderCalls;
  await app._preClose({});
  assert.equal(app.renderCalls,count,'closing queued a forced render of the lobby');
  assert.equal(app.closing,true);
  await app._onClose({});app.rendered=false;
  if(role==='player') {
    const before=app.renderCalls;
    for(const fn of network.handlers.raceState)fn({race:network.activeRace,snapshot:null});
    assert.equal(app.renderCalls,before,'closed player view reopened on unsolicited state');
    assert.equal(sent.some(m=>m.type==='leave-race'),false,'closing permanently abandoned the car');
  }
  app.shutdown();host.destroy();player.destroy();game.user=beforeUser;
}

// Delayed saves may persist, but cannot launch an obsolete test drive after
// navigation/close or supersede the user's newer launch intent.
for(const outcome of ['navigate','close','latest']) {
  listeners.length=0;const network=makeNetwork('host'),app=new BigRacesApp(network);
  app.element={querySelector:()=>null,querySelectorAll:()=>[],contains:()=>true};
  app.rendered=true;await app._onRender({},{});
  const starts=[];app.runtime.start=options=>starts.push(options);
  const originalSet=game.settings.set;let release;
  const gate=new Promise(resolve=>release=resolve);
  game.settings.set=async()=>{await gate;};
  const click=action=>BigRacesApp.DEFAULT_OPTIONS.actions[action].call(app,{preventDefault(){}});
  click('practice');
  if(outcome==='navigate')click('show-lobby');
  if(outcome==='close'){await app._preClose({});await app._onClose({});app.rendered=false;}
  if(outcome==='latest')click('practice');
  release();for(let i=0;i<8;i++)await Promise.resolve();
  assert.equal(starts.length,outcome==='latest'?1:0,`obsolete launch survived ${outcome}`);
  game.settings.set=originalSet;app.shutdown();network.destroy();
}

// Leaving results is an explicit presentation choice too. State discovery must
// not pull a player back into the finished race when browsing Garage/Lobby.
for(const action of ['results-lobby','show-garage','show-lobby']) {
  const {host,player}=setup(),beforeUser=game.user;game.user=users.get('player');
  const app=new BigRacesApp(player);
  for(const fn of player.handlers.start)fn(player.activeRace);
  as('host',()=>host.sendResults({cars:host.activeRace.entries.map((e,i)=>({id:e.id,finished:true,finishTime:100+i}))}));
  assert.equal(app.screen,'results');
  app.element={querySelector:()=>null,querySelectorAll:()=>[],contains:()=>true};
  await app._onRender({},{});
  BigRacesApp.DEFAULT_OPTIONS.actions[action].call(app,{preventDefault(){}});
  advance(1100);player.requestState();
  assert.equal(app.screen,action==='show-garage'?'garage':'lobby',`state reply undid ${action}`);
  app.shutdown();host.destroy();player.destroy();game.user=beforeUser;
}

// A failed build write stays on the current form with its draft intact and
// produces a handled error, rather than an unhandled event-handler rejection.
{
  listeners.length=0;const network=makeNetwork('host'),app=new BigRacesApp(network);
  app.element={querySelector:()=>null,querySelectorAll:()=>[],contains:()=>true};
  app.rendered=true;await app._onRender({},{});app.garage.build.name='Unsaved draft';
  const originalSet=game.settings.set,originalError=ui.notifications.error,originalConsole=console.error,errors=[];
  game.settings.set=async()=>{throw new Error('client storage unavailable');};
  ui.notifications.error=message=>errors.push(message);console.error=()=>{};
  BigRacesApp.DEFAULT_OPTIONS.actions['save-build'].call(app,{preventDefault(){}});
  for(let i=0;i<8;i++)await Promise.resolve();
  assert.equal(errors.length,1);assert.equal(app.screen,'garage');assert.equal(app.garage.build.name,'Unsaved draft');
  assert.notEqual(app.garage.comparisonBuild.name,'Unsaved draft');
  game.settings.set=originalSet;ui.notifications.error=originalError;console.error=originalConsole;
  app.shutdown();network.destroy();
}

// A reconnect can discover a finished race while the newly opened app is still
// on Garage; this is a valid transition to Results, not a rejected UI state.
{
  const {host,player}=setup(),beforeUser=game.user;game.user=users.get('player');
  as('host',()=>host.sendResults({cars:host.activeRace.entries.map((e,i)=>({id:e.id,finished:true,finishTime:100+i}))}));
  const app=new BigRacesApp(player);player.requestState();
  assert.equal(app.screen,'results','cold reconnect could not present finished results from Garage');
  app.shutdown();host.destroy();player.destroy();game.user=beforeUser;
}

// Preferences are optional persistence: camera/map must apply immediately,
// and an older acknowledgement must not rewind the latest choice.
{
  const originalSet=game.settings.set,originalWarn=ui.notifications.warn,originalConsoleWarn=console.warn;
  const runtime=new RaceRuntime({network:{},isRaceActive:()=>true,onFinished(){}}),cameras=[],maps=[],pending=[],warnings=[];
  runtime.renderer={setCameraMode:mode=>cameras.push(mode),setMinimapEnabled:enabled=>maps.push(enabled)};
  runtime.input.focus=()=>{};document.querySelectorAll=()=>[];
  game.settings.set=()=>new Promise(resolve=>pending.push(resolve));
  const first=runtime.setCameraMode('chase'),second=runtime.setCameraMode('overview');
  assert.deepEqual(cameras,['chase','overview'],'camera waited for preference persistence');
  pending[1]();await second;pending[0]();await first;
  assert.equal(cameras.at(-1),'overview','older camera ACK undid the latest choice');
  const off=runtime.toggleMinimap(),on=runtime.toggleMinimap();
  assert.deepEqual(maps,[false,true],'map waited for preference persistence');
  pending[3]();await on;pending[2]();await off;assert.equal(maps.at(-1),true);
  ui.notifications.warn=message=>warnings.push(message);console.warn=()=>{};
  game.settings.set=async()=>{throw new Error('client storage unavailable');};
  await runtime.setCameraMode('chase');await runtime.toggleMinimap();
  assert.equal(runtime.cameraMode,'chase');assert.equal(warnings.length,1,'preference errors were silent or spammed');
  runtime.renderer=null;runtime.destroy();
  game.settings.set=originalSet;ui.notifications.warn=originalWarn;console.warn=originalConsoleWarn;delete document.querySelectorAll;
}

// A GM who recovers another host's lobby need not be a driver. Starting the
// race must still create exactly one authoritative Worker while duplicates spectate.
{
  const { host, player } = setup(), previousWorker = globalThis.Worker, previousUser = game.user;
  const rescuerId = "rescue-gm";
  users.set(rescuerId, { id: rescuerId, name: "Rescue GM", isGM: true, active: true });
  game.user = users.get(rescuerId);
  let liveWorkers = 0;
  globalThis.Worker = class {
    constructor() { liveWorkers++; this.alive = true; }
    addEventListener() {} removeEventListener() {} postMessage() {}
    terminate() { if (this.alive) { liveWorkers--; this.alive = false; } }
  };
  host.destroy();
  player.hostOffline = true; // the remaining participant has timed out the former host
  const rescuer = makeNetwork(rescuerId), app = as(rescuerId, () => new BigRacesApp(rescuer));
  as(rescuerId, () => rescuer.requestState());
  assert.equal(as(rescuerId, () => rescuer.recoverOrphanedSession()), true);
  assert.equal(as(rescuerId, () => rescuer.participant), null);
  const entries = [{ id: "car-player", userId: "player", build: cloneDefaultBuild() }];
  as(rescuerId, () => rescuer.startRace(entries));
  assert.equal(app.runtime.isHost, true, "a non-participant GM did not start authority");
  assert.equal(app.screen, "race");
  assert.equal(app.runtime.localCarId, null);
  assert.equal(liveWorkers, 1);
  const duplicate = makeNetwork(rescuerId), duplicateApp = as(rescuerId, () => new BigRacesApp(duplicate));
  as(rescuerId, () => duplicate.requestState());
  assert.equal(duplicateApp.runtime.isHost, false);
  assert.equal(liveWorkers, 1, "secondary GM window started a second Worker");
  as(rescuerId, () => rescuer.stopRace());
  app.shutdown(); duplicateApp.shutdown(); rescuer.destroy(); duplicate.destroy(); player.destroy();
  assert.equal(liveWorkers, 0);
  users.delete(rescuerId);
  game.user = previousUser;
  if (previousWorker === undefined) delete globalThis.Worker; else globalThis.Worker = previousWorker;
}

// Closing the window as an active driver prompts for confirmation so players do not lose focus accidentally.
{
  const { host, player } = setup(), beforeUser = game.user;
  game.user = users.get("player");
  const app = new BigRacesApp(player);
  for (const fn of player.handlers.start) fn(player.activeRace);
  let confirms = 0;
  foundry.applications.api.DialogV2.confirm = async () => { confirms++; return false; };
  await app.close({});
  assert.equal(confirms, 1, "active driver close did not ask for confirmation");
  assert.equal(app.closeConfirmed, false);
  assert.equal(app.screen, "race", "declining close exited the active race");

  const baseProto = Object.getPrototypeOf(BigRacesApp.prototype);
  const originalBaseClose = baseProto.close;
  let superCloses = 0;
  baseProto.close = async function stubBaseClose(options) {
    superCloses++;
    await this._preClose?.(options);
    await this._onClose?.(options);
    return this;
  };
  try {
    foundry.applications.api.DialogV2.confirm = async () => {
      for (const fn of player.handlers.results) {
        fn({ raceId: player.activeRace.raceId, cars: [{ id: "car-player", finished: true }] });
      }
      return true;
    };
    await app.close({});
    assert.equal(superCloses, 1, "close stopped working when the same race finished into results during confirm");

    for (const fn of player.handlers.start) {
      fn({ ...player.activeRace, raceId: "race-replacement", sessionId: "race-replacement" });
    }
    assert.equal(app.screen, "race");
    assert.equal(app.runtime.currentRaceId, "race-replacement");
    foundry.applications.api.DialogV2.confirm = async () => {
      for (const fn of player.handlers.start) {
        fn({ ...player.activeRace, raceId: "race-newer", sessionId: "race-newer" });
      }
      return true;
    };
    await app.close({});
    assert.equal(superCloses, 1, "stale confirm closed a different replacement race");
    assert.equal(app.screen, "race");
    assert.equal(app.runtime.currentRaceId, "race-newer");
  } finally {
    baseProto.close = originalBaseClose;
  }

  app.shutdown(); host.destroy(); player.destroy(); game.user = beforeUser;
  foundry.applications.api.DialogV2.confirm = async () => true;
}

// Host early finish can publish current standings via DialogV2.wait instead of discarding the race.
{
  const { host, player } = setup();
  const app = new BigRacesApp(host);
  for (const fn of host.handlers.start) fn(host.activeRace);
  const originalWait = foundry.applications.api.DialogV2.wait;
  foundry.applications.api.DialogV2.wait = async () => "results";
  try {
    await BigRacesApp.DEFAULT_OPTIONS.actions["abandon-race"].call(app, { preventDefault() {} });
  } finally {
    if (originalWait === undefined) delete foundry.applications.api.DialogV2.wait;
    else foundry.applications.api.DialogV2.wait = originalWait;
  }
  assert.equal(host.lobby.phase, "results", "early finish did not publish results");
  assert.equal(player.lobby.phase, "results");
  app.shutdown(); host.destroy(); player.destroy();
}

console.log("session-regression-tests: ok (single host instance, view lifecycle, obsolete launches, results dismissal, preferences, control sessions, close confirm, early results)");
