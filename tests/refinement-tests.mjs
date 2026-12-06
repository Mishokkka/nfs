import assert from "node:assert/strict";
import { RaceSimulation, neutralInput } from "../scripts/physics.js";
import { cloneDefaultBuild, resolveBuild } from "../scripts/catalog.js";
import { generateTrack } from "../scripts/track.js";
import { estimateBuildPerformance, compareBuildPerformance } from "../scripts/physics/build-preview.js";
import { GripFeedback } from "../scripts/rendering/grip-feedback.js";

const build = cloneDefaultBuild(), resolved = resolveBuild(build);
assert.ok(Object.values(resolved.overflow).every(value => value === 0), "starter kit wastes rating points");
const preview = estimateBuildPerformance(resolved);
assert.ok(preview.zeroTo100 > 6 && preview.zeroTo100 < 8);
assert.ok(preview.brakingDistance > 24 && preview.brakingDistance < 34);
assert.ok(preview.lateralBudget > 2.7 && preview.lateralBudget < 3.6);
assert.equal(estimateBuildPerformance(resolveBuild({ ...build, name: "A different name" })), preview, "renaming reran the physics preview");
assert.ok(compareBuildPerformance(resolved, resolved).every(metric => metric.comparison === ""));
const oldBuild = { ...build, running: "grip" };
const durability = compareBuildPerformance(resolved, resolveBuild(oldBuild)).find(metric => metric.key === "maxHealth");
assert.equal(durability.comparisonClass, "is-better");
const slow = resolveBuild({ ...build, frame: "spider", core: "hammer", transmission: "short", steering: "counter", running: "grip", body: "short" });
assert.ok(estimateBuildPerformance(slow).maxSpeed < 100, "reachability fixture must be unable to reach 100 km/h");
{
  const comparison = compareBuildPerformance(slow, resolved).find(metric => metric.key === "zeroTo100");
  assert.equal(comparison.value, "—");
  assert.equal(comparison.comparisonClass, "is-worse");
}

{
  const feedback = new GripFeedback(), car = { id: "a", angle: 0, vx: 400, vy: 140, driftAmount: 0 };
  assert.equal(feedback.update(car, 100), "", "one contact impulse caused a warning");
  assert.equal(feedback.update(car, 160), "");
  assert.match(feedback.update(car, 240), /Снос/);
  assert.match(feedback.update({ ...car, vy: 0 }, 260), /Снос/, "warning flickered on one clean frame");
  assert.equal(feedback.update({ ...car, vy: 0 }, 600), "");
  assert.equal(feedback.update({ ...car, id: "other" }, 620), "", "warning leaked between cars");
  assert.match(feedback.update({ ...car, driftAmount: .8 }, 640), /Управляемый занос/);
  assert.equal(feedback.update({ ...car, vx: 10, vy: 10 }, 660), "");
}

console.log("refinement-tests: ok (garage estimates and slip feedback)");
