// Feature: 06-matching-and-notification, Property 4: Sends start at least a second apart, and never wait longer than needed
// **Validates: Requirements 6.12**
//
// For any sequence of sends through one PacedEmailSender, with any time between the calls (0 to 3,000 ms on a manual
// clock), any time each inner send takes, and any inner sends that reject, each inner send starts at least 1,000 ms
// after the previous one started, each wait is exactly max(0, 1,000 − elapsed since the previous start), the first
// send doesn't wait, and each call resolves or rejects with exactly what the inner sender gave.
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";

import { PacedEmailSender } from "../../../../src/adapters/ses/PacedEmailSender";
import type { EmailSender, OutgoingEmail } from "../../../../src/application/ports/EmailSender";
import { RecordingEmailSender } from "../../../fakes/RecordingEmailSender";

const MIN_INTERVAL_MS: number = 1_000;
const EMAIL: OutgoingEmail = {
  to: "alice@example.com",
  subject: "🎾 1 tennis court available!",
  text: "Hi Alice,",
  html: "<p>Hi Alice,</p>",
};

interface Step {
  /** Time on the manual clock between the previous call settling and this call. */
  readonly gapMs: number;
  /** Time the inner send takes before it settles. */
  readonly durationMs: number;
  readonly fails: boolean;
}

// Durations past 1,000 ms let a slow send alone use up the interval, so the next call needs no wait even with no gap.
const stepArb: fc.Arbitrary<Step> = fc.record({
  gapMs: fc.integer({ min: 0, max: 3_000 }),
  durationMs: fc.integer({ min: 0, max: 1_500 }),
  fails: fc.boolean(),
});

type Outcome = { readonly resolved: string } | { readonly rejected: unknown };

describe("R6.12 Property 4: sends start at least a second apart, and never wait longer than needed", () => {
  it("waits exactly max(0, 1,000 − elapsed) before each send and passes on what the inner sender gave", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 12 }), async (steps: Step[]) => {
        let now: number = 1_798_372_800_000;
        let current: number = 0;
        // The sleeps made during each call, so a wait is attributed to the send it preceded.
        const sleepsByCall: number[][] = steps.map((): number[] => []);
        const startsMs: number[] = [];
        const recording: RecordingEmailSender = new RecordingEmailSender();
        // The error each failing inner send rejected with, so the paced call's rejection can be checked by identity.
        const failures: (Error | undefined)[] = steps.map((): undefined => undefined);

        // Records when each inner send starts, then takes its step's duration on the manual clock before the
        // recording fake settles it, so the next call sees the time a real send would have used.
        const inner: EmailSender = {
          send: async (email: OutgoingEmail): Promise<string> => {
            const step: Step = steps[current] as Step;
            startsMs.push(now);
            now += step.durationMs;
            if (step.fails) {
              const failure: Error = new Error(`SES refused send ${current}`);
              failures[current] = failure;
              recording.failNext(failure);
            }
            return recording.send(email);
          },
        };
        const paced: PacedEmailSender = new PacedEmailSender(inner, {
          minIntervalMs: MIN_INTERVAL_MS,
          nowMs: () => now,
          sleep: (ms: number) => {
            (sleepsByCall[current] as number[]).push(ms);
            now += ms;
            return Promise.resolve();
          },
        });

        const callsMs: number[] = [];
        const outcomes: Outcome[] = [];
        for (const [i, step] of steps.entries()) {
          current = i;
          now += step.gapMs;
          callsMs.push(now);
          try {
            outcomes.push({ resolved: await paced.send(EMAIL) });
          } catch (caught: unknown) {
            outcomes.push({ rejected: caught });
          }
        }

        // Every call reaches the inner sender exactly once.
        expect(startsMs).toHaveLength(steps.length);
        expect(sleepsByCall[0]).toEqual([]);
        expect(startsMs[0]).toBe(callsMs[0]);

        for (let i = 1; i < steps.length; i += 1) {
          const previousStart: number = startsMs[i - 1] as number;
          const call: number = callsMs[i] as number;
          const start: number = startsMs[i] as number;
          const wait: number = Math.max(0, MIN_INTERVAL_MS - (call - previousStart));
          expect(start - previousStart).toBeGreaterThanOrEqual(MIN_INTERVAL_MS);
          expect(sleepsByCall[i]).toEqual(wait > 0 ? [wait] : []);
          expect(start).toBe(call + wait);
        }

        // The recording fake resolves to msg-N for the N-th accepted send and rejects with the error it was given.
        let accepted: number = 0;
        for (const [i, step] of steps.entries()) {
          const outcome: Outcome = outcomes[i] as Outcome;
          if (step.fails) {
            expect("rejected" in outcome).toBe(true);
            expect((outcome as { rejected: unknown }).rejected).toBe(failures[i]);
          } else {
            accepted += 1;
            expect(outcome).toEqual({ resolved: `msg-${accepted}` });
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
