import { serviceClient } from "./helpers";

/**
 * Turns quiet hours off in the test database, so messages are sent (and
 * can be checked) straight away at any time of day, and puts the date our
 * rates are in for far ahead, so tests can post work weeks ahead in any
 * June. The quiet hours and rates tests set their own.
 */
export default async function globalSetup() {
  const service = serviceClient();
  const { error } = await service
    .from("settings")
    .update({ value: { start: "00:00", end: "00:00" } })
    .eq("key", "quiet_hours");
  if (error) throw new Error(`Couldn't turn quiet hours off: ${error.message}`);
  const { error: ratesError } = await service
    .from("settings")
    .upsert(
      { key: "rates_checked_until", value: "2099-12-31" },
      { onConflict: "key" },
    );
  if (ratesError) {
    throw new Error(`Couldn't set the rates date: ${ratesError.message}`);
  }
}
