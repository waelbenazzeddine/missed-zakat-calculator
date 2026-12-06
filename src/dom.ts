import { asciiDigits, decimalInput, language, localDecimal, tr } from "./i18n";

export type Child = Node | string | null | false | undefined;
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

export function button(
  text: string,
  action: () => void,
  className = "secondary",
) {
  const node = el("button", { type: "button", class: className }, text);
  node.addEventListener("click", action);
  return node;
}

export function field(caption: string, input: HTMLElement) {
  return el("label", { class: "field" }, el("span", {}, caption), input);
}

export function valueInput(
  name: string,
  value: string,
  type = "text",
  required = false,
) {
  const localizedDate = type === "date" && language() !== "en";
  const input = el("input", {
    name,
    type: localizedDate ? "text" : type,
    value,
  });
  input.required = required;
  if (localizedDate) {
    input.dataset.historicalDate = "";
    input.placeholder = tr("YYYY-MM-DD", "AAAA-MM-JJ", "YYYY-MM-DD");
  }
  if (
    name.endsWith("Min") ||
    name.endsWith("Max") ||
    ["opening", "recent", "low", "high", "savingsRate"].includes(name)
  ) {
    input.inputMode = "decimal";
    input.value = localDecimal(value);
    input.dir = "ltr";
  }
  if (type === "date") input.dir = "ltr";
  return input;
}

export function formData(form: HTMLFormElement) {
  const data = new FormData(form);
  for (const input of form.querySelectorAll<HTMLInputElement>(
    'input[inputmode="decimal"], input[data-historical-date]',
  )) {
    if (input.disabled || !input.name || !data.has(input.name)) continue;
    const value = input.value;
    const canonical =
      input.inputMode === "decimal"
        ? decimalInput(value)
        : asciiDigits(value).replace(/\s+(?:au|إلى)\s+/gu, " to ");
    data.set(input.name, canonical);
  }
  return data;
}

export function select(
  name: string,
  value: string,
  options: readonly (readonly [string, string])[],
) {
  const input = el(
    "select",
    { name },
    ...options.map(([key, text]) => el("option", { value: key }, text)),
  );
  input.value = value;
  return input;
}

export function toggle(name: string, label: string, checked: boolean) {
  const input = el("input", { type: "checkbox", name });
  input.checked = checked;
  return el("label", { class: "check" }, input, el("span", {}, label));
}

export function link(text: string, href: string) {
  return el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
}
