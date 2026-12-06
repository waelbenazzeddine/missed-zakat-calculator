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
  const input = el("input", { name, type, value });
  input.required = required;
  if (name.endsWith("Min") || name.endsWith("Max")) input.inputMode = "decimal";
  return input;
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
