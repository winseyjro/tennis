// Child-process entry for R21.7, run by EmailComposer.test.ts as `node --import tsx printFixtureEmail.ts` with TZ,
// LANG and LC_ALL set. Jest gives each test file a copy of process.env, so setting TZ inside a test never reaches the
// real process and can't change its time zone; a child process gets a genuinely different zone and ICU default
// locale. Not a test file itself (no .test.ts suffix), so Jest doesn't collect it.
import { composeFixtureEmail, type FixtureEmail } from "./emailComposerFixture";

export interface FixtureRun {
  readonly email: FixtureEmail;
  /** The child's resolved zone, default locale and offset, so the test can show the environment really changed. */
  readonly timeZone: string;
  readonly locale: string;
  readonly offsetMinutes: number;
}

const resolved: Intl.ResolvedDateTimeFormatOptions = new Intl.DateTimeFormat().resolvedOptions();
const run: FixtureRun = {
  email: composeFixtureEmail(),
  timeZone: resolved.timeZone,
  locale: resolved.locale,
  offsetMinutes: new Date(Date.UTC(2026, 11, 27, 12)).getTimezoneOffset(),
};
process.stdout.write(JSON.stringify(run));
