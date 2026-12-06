import { performance } from "node:perf_hooks";
import { createServer } from "vite";

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, watch: null, ws: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
});
try {
  const sources = await Promise.all(
    [
      "dataset",
      "storage",
      "annual",
      "approximate-date",
      "reconstruction",
      "scenarios",
      "engine",
      "market",
    ].map((part) => server.ssrLoadModule("/src/" + part + ".ts")),
  );
  const [
    { annualExchangeData, bundled, bundledMetals },
    { newSave },
    { prepareAnnual },
    { parseDateWindow, workingDate },
    { defaultAssistance, candidateBalances },
    { compareAnnual },
    { calculate },
    { historicalRate },
  ] = sources;
  const fixed = (x) => ({ min: String(x), max: String(x) });
  function sample(years, approximate = false, dimensions = 0) {
    const year = 2026 - years;
    const start = parseDateWindow(approximate ? String(year) : year + "-07-08");
    const model = newSave("2026-12-01", workingDate(start));
    model.metalDataset = bundledMetals.version;
    model.policy.paymentsComplete = true;
    model.annual = {
      started: true,
      schedule: "estimate",
      start,
      interruptions: [],
      rows: [],
      assistance: {
        ...structuredClone(defaultAssistance),
        method: "events",
        useProposals: true,
        memories: [
          {
            id: "opening",
            when: parseDateWindow(year + "-01-01"),
            kind: "exact",
            value: fixed(8000),
            note: "",
          },
          {
            id: "closing",
            when: parseDateWindow("2026-12-01"),
            kind: "exact",
            value: fixed(14000),
            note: "",
          },
        ],
      },
    };
    if (year < 2000)
      model.prices = ["gold", "silver"].map((kind) => ({
        id: kind,
        kind,
        from: year + "-01-01",
        to: "2000-09-07",
        basis: "period",
        source: "Benchmark fixture",
        value: fixed(kind === "gold" ? 30 : 1),
      }));
    for (let i = 0; i < dimensions; i++) {
      const current = year + 1 + (i % (years - 1));
      const month = String(2 + Math.floor(i / (years - 1))).padStart(2, "0");
      model.annual.assistance.events.push({
        id: "e" + i,
        when: parseDateWindow(current + "-" + month),
        kind: "expense",
        value: { min: "50", max: "150" },
        note: "",
      });
    }
    return model;
  }
  function measure(label, action, repeat = 5) {
    action();
    const milliseconds = [];
    let last;
    for (let i = 0; i < repeat; i++) {
      const start = performance.now();
      last = action();
      milliseconds.push(performance.now() - start);
    }
    milliseconds.sort((a, b) => a - b);
    console.log(
      label +
        "  " +
        milliseconds[Math.floor(repeat / 2)].toFixed(2) +
        " ms median (" +
        repeat +
        " samples)",
    );
    return last;
  }
  console.log(
    process.version +
      " · " +
      process.platform +
      " " +
      process.arch +
      " · " +
      bundled.observations.length +
      " ECB and " +
      bundledMetals.observations.length +
      " NBU records",
  );
  for (const years of [5, 10, 20, 30]) {
    const model = sample(years);
    const lines = measure("Reconstruct " + years + " years", () =>
      candidateBalances(model),
    );
    if (lines.rows.length < years - 1)
      throw new Error("Benchmark did not reconstruct the selected horizon");
  }
  const dated = sample(30, true);
  const schedules = measure("Date schedules over 30 years", () =>
    compareAnnual(dated, bundled, bundledMetals),
  ).schedules;
  console.log(
    "  " +
      schedules.evaluated +
      " dates, " +
      schedules.complete +
      " complete estimates",
  );
  const detailed = sample(30, true, 36);
  detailed.annual.assistance.custom = {
    start: "late",
    events: "early",
    interruptions: "central",
    wealth: "high",
    prices: "central",
    payments: "recorded",
    paymentAmount: "central",
  };
  const variations = measure(
    "Scenarios and 72 event uncertainties",
    () => compareAnnual(detailed, bundled, bundledMetals),
    3,
  );
  console.log("  " + variations.impacts.length + " ranked dimensions");
  measure("Build indexes over both market datasets", () =>
    prepareAnnual(dated, bundled, bundledMetals),
  );
  measure("Cold index and lookup for one additional FX series", () =>
    historicalRate({ ...annualExchangeData.GBP }, "2025-06-27", true),
  );
  const native = sample(20, true);
  native.annual.currency = "GBP";
  native.annual.currencyDataset = annualExchangeData.GBP.metadata.version;
  measure("GBP scenario comparison over 20 years", () =>
    compareAnnual(native, bundled, bundledMetals, annualExchangeData.GBP),
  );
  measure(
    "Advanced bounds over 10 years",
    () => calculate(sample(10), bundled, bundledMetals),
    3,
  );
} finally {
  await server.close();
}
