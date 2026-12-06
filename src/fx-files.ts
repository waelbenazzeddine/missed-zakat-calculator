import { diagnostic } from "./i18n";
import { z } from "zod";
import { ordinal } from "./calendar";
import { amount, date } from "./schema";
import { ticks } from "./quantity";
import type { FxDataset } from "./market";

const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const snapshot = (currency: "USD" | "GBP" | "CAD" | "CHF") =>
  z.strictObject({
    metadata: z.strictObject({
      source: z.literal("European Central Bank"),
      url: z.literal(
        `https://data-api.ecb.europa.eu/service/data/EXR/D.${currency}.EUR.SP00.A?format=csvdata`,
      ),
      reuse: z.literal(
        "https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html",
      ),
      series: z.literal(`EXR.D.${currency}.EUR.SP00.A`),
      frequency: z.literal("daily business days"),
      quality: z.literal("normal official reference observation"),
      unit: z.literal(`${currency} per EUR`),
      imputation: z.literal("none"),
      retrieved: date,
      first: date,
      last: date,
      count: z.number().int().positive(),
      knownClosures: z.number().int().nonnegative(),
      maxGapDays: z.number().int().positive().max(7),
      rawSha256: checksum,
      version: z
        .string()
        .regex(new RegExp(`^ecb-${currency.toLowerCase()}-[a-f0-9]{64}$`)),
    }),
    observations: z
      .array(z.tuple([date, amount]))
      .min(1)
      .max(25_000),
    closures: z.array(date).max(2500),
  });

export async function readFxFile(
  file: File,
  currency: "USD" | "GBP" | "CAD" | "CHF" = "USD",
): Promise<FxDataset> {
  if (file.size > 4_000_000)
    throw new Error(diagnostic("fx-files.select_an_ecb_snapshot_under_mb"));
  const output = snapshot(currency).parse(JSON.parse(await file.text()));
  const { observations, closures, metadata } = output;
  const rateDays = new Set(observations.map(([day]) => day));
  let gap = 0;
  observations.forEach(([day, price], index) => {
    const weekday = new Date(day + "T00:00:00Z").getUTCDay();
    const rate = ticks(price);
    if (
      day > metadata.retrieved ||
      weekday === 0 ||
      weekday === 6 ||
      rate < 40_000_000n ||
      rate > 250_000_000n
    )
      throw new Error(
        diagnostic("fx-files.the_ecb_file_includes_an_invalid_reference"),
      );
    if (index) {
      const elapsed = ordinal(day) - ordinal(observations[index - 1][0]);
      const old = ticks(observations[index - 1][1]);
      const verifiedMove =
        currency === "CHF" &&
        day === "2015-01-15" &&
        old === ticks("1.201") &&
        rate === ticks("1.028");
      if (
        elapsed < 1 ||
        (!verifiedMove && (rate * 10n < old * 9n || rate * 10n > old * 11n))
      )
        throw new Error(
          diagnostic("fx-files.the_ecb_file_includes_conflicting_observations"),
        );
      gap = Math.max(gap, elapsed);
    }
  });
  if (
    observations.length !== metadata.count ||
    metadata.first !== observations[0][0] ||
    metadata.last !== observations.at(-1)![0] ||
    metadata.maxGapDays !== gap ||
    closures.length !== metadata.knownClosures ||
    closures.some(
      (day, i) =>
        rateDays.has(day) ||
        day < metadata.first ||
        day > metadata.retrieved ||
        (i > 0 && closures[i - 1] >= day),
    )
  )
    throw new Error(
      diagnostic("fx-files.the_ecb_coverage_metadata_and_dates_do"),
    );
  const bytes = new TextEncoder().encode(
    JSON.stringify([observations, closures]),
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const version =
    `ecb-${currency.toLowerCase()}-` +
    Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (version !== metadata.version)
    throw new Error(
      diagnostic("fx-files.the_ecb_snapshot_checksum_does_not_match"),
    );
  return output;
}
