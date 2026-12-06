// @ts-check

/**
 * The live race HUD is painted inside the race canvas by RaceRenderer.
 * Keeping rapidly changing time, speed and meter values out of Foundry's DOM
 * avoids a full application style/layout/composite pass every few hundred ms.
 * This controller now only manages discrete pit-overlay transitions.
 */
export class RaceHud {
  constructor({ pitUi }) {
    this.pitUi = pitUi;
    this.pitSignature = "";
    this.updateCount = 0;
  }

  mount() {
    this.pitSignature = "";
    this.updateCount = 0;
  }

  destroy() {
    this.pitSignature = "";
    this.updateCount = 0;
  }

  update(car, snapshot) {
    if (!snapshot) return;
    this.updateCount += 1;
    const pitSignature = car ? `${car.pitState ?? "track"}:${car.pitAttemptId ?? ""}:${car.pitStopsCompleted ?? 0}:${car.pitWord ?? ""}` : "spectator";
    if (pitSignature === this.pitSignature) return;
    this.pitSignature = pitSignature;
    this.pitUi.update(car ?? {});
  }

  getDiagnosticStats() {
    return {
      mode: "canvas",
      updateIntervalMs: 0,
      pending: false,
      updateCount: this.updateCount,
      domWrites: 0
    };
  }
}
