// Share 2 of 3 of the hours of `tests/helpers/clock-hours.mts` (#566, #695). Each file runs the base hour too, so every
// hour is compared with the same one. The timeout covers the run beside the parallel unit run on a loaded runner.
import test from "node:test";
import { hoursOf, sameResultsAt } from "./helpers/clock-hours.mts";

test("C1, C2: library-onair, tracks and storage pass and give the same results at every hour of the schedule, share 2 of 3", { timeout: 900_000 }, (t) => sameResultsAt(t, hoursOf(2)));
