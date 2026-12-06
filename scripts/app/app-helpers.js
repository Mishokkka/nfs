// @ts-check

export const APP_SCREENS = Object.freeze(["garage", "lobby", "race", "results"]);

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function compactOptionName(value, maxLength = 24) {
  const replacements = [
    ["Кристаллический", "Крист."],
    ["Гироскопическая", "Гироскоп."],
    ["Контррулевая", "Контрруль"],
    ["Универсал Аллантре", "Универсал"],
    ["Самозатягивающаяся", "Самозатяг."],
    ["Дополнительное", "Доп."],
    ["Специального", "спец."]
  ];
  let text = String(value ?? "");
  for (const [from, to] of replacements) text = text.replace(from, to);
  return text.length > maxLength ? `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…` : text;
}

export function optionList(entries, selected) {
  return entries.map((entry) => ({
    ...entry,
    displayName: compactOptionName(entry.name),
    selected: entry.id === selected
  }));
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const totalCentiseconds = Math.max(0, Math.round(seconds * 100));
  const minutes = Math.floor(totalCentiseconds / 6000);
  const remaining = totalCentiseconds % 6000;
  const wholeSeconds = Math.floor(remaining / 100);
  const centiseconds = remaining % 100;
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}.${String(centiseconds).padStart(2, "0")}`;
}
