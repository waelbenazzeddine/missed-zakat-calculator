import { el, valueInput } from "./dom";
import { validationMessage } from "./storage";

export function annualForm(
  label: string,
  children: HTMLElement[],
  submit: string,
  apply: (data: FormData) => void,
) {
  const alert = el("p", { class: "error", role: "alert" });
  const node = el(
    "form",
    { class: "editor", "aria-label": label },
    ...children,
    alert,
    el("button", { type: "submit", class: "primary" }, submit),
  );
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      apply(new FormData(node));
    } catch (issue) {
      alert.textContent = validationMessage(issue);
    }
  });
  return node;
}

export function formValue(data: FormData, key: string) {
  return String(data.get(key) ?? "").trim();
}

export function dateText(name: string, initial = "", required = false) {
  const input = valueInput(name, initial, "text", required);
  input.placeholder = "YYYY-MM-DD, YYYY-MM or YYYY";
  return input;
}
export const dateHelp =
  "Use a Gregorian day, month, year, two dates separated by ‘to’, or AH YYYY-MM-DD for a civil Hijri date.";
