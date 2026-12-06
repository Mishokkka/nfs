// @ts-check

import { MODULE_ID } from "../constants.js";
import { SOUND_PATH_SETTINGS } from "./sound-manager.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

async function submitSoundPaths(_event, _form, formData) {
  const values = formData?.object ?? {};
  for (const setting of SOUND_PATH_SETTINGS) {
    const next = String(values[setting.key] ?? "").trim() || setting.defaultPath;
    let current = setting.defaultPath;
    try {
      const saved = game.settings.get(MODULE_ID, setting.key);
      if (typeof saved === "string" && saved.trim()) current = saved.trim();
    } catch (_) {
      // Fall back to default when reading in isolated test environments.
    }
    if (next !== current) await game.settings.set(MODULE_ID, setting.key, next);
  }
  ui.notifications?.info?.("Пути звуковых файлов сохранены.");
}

function resetSoundPathFields() {
  for (const setting of SOUND_PATH_SETTINGS) {
    const picker = this.element?.querySelector?.(`[name="${setting.key}"]`);
    if (picker) picker.value = setting.defaultPath;
  }
}

export class SoundPathsMenu extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "fbl-need-for-speed-sound-paths",
    classes: ["fbl-need-for-speed"],
    tag: "form",
    window: {
      title: "Большие Гонки: звуковые файлы",
      icon: "fas fa-volume-high",
      resizable: true
    },
    position: { width: 560 },
    form: {
      handler: submitSoundPaths,
      submitOnChange: false,
      closeOnSubmit: true
    },
    actions: {
      "reset-defaults": resetSoundPathFields
    }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/sound-paths-menu.hbs` }
  };

  async _prepareContext() {
    return {
      settings: SOUND_PATH_SETTINGS.map((setting) => {
        let value = setting.defaultPath;
        try {
          const saved = game.settings.get(MODULE_ID, setting.key);
          if (typeof saved === "string" && saved.trim()) value = saved;
        } catch (_) {
          // Keep default path in standalone/unregistered checks.
        }
        return { ...setting, value };
      })
    };
  }
}
