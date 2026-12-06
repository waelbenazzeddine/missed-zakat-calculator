import { el, formData, valueInput } from "./dom";
import { validationMessage } from "./storage";
import { tr } from "./i18n";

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
      const data = formData(node);
      for (const input of node.querySelectorAll<HTMLInputElement>(
        "input[data-historical-date][max]",
      )) {
        const entered = data.get(input.name);
        if (
          typeof entered === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(entered) &&
          entered > input.max
        )
          throw new Error(
            tr(
              "Enter a date on or before today.",
              "Saisissez une date qui ne dépasse pas aujourd’hui.",
              "أدخل تاريخ اليوم أو تاريخًا أسبق.",
            ),
          );
      }
      apply(data);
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
  input.dataset.historicalDate = "";
  input.dir = "ltr";
  input.placeholder = tr(
    "YYYY-MM-DD, YYYY-MM or YYYY",
    "AAAA-MM-JJ, AAAA-MM ou AAAA",
    "YYYY-MM-DD / YYYY-MM / YYYY",
  );
  return input;
}
export const dateHelp = () =>
  tr(
    "Use a Gregorian day, month, year, two dates separated by ‘to’, or AH YYYY-MM-DD for a civil Hijri date.",
    "Saisissez un jour, un mois, une année, deux dates séparées par « au » ou une date hégirienne civile au format AH AAAA-MM-JJ.",
    "أدخل يومًا أو شهرًا أو سنةً ميلادية، أو تاريخين تفصل بينهما «إلى»، أو تاريخًا هجريًا مدنيًا بصيغة AH YYYY-MM-DD.",
  );
