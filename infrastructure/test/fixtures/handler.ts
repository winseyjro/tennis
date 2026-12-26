// Entry file used only by TennisFunction.test.ts, so the construct has something real to bundle with esbuild.
// The event and result types are written out here because `@types/aws-lambda` isn't installed and a test fixture
// shouldn't add a dependency.

export interface FixtureEvent {
  readonly name?: string;
}

export interface FixtureResult {
  readonly statusCode: number;
  readonly body: string;
}

export const handler = async (event: FixtureEvent): Promise<FixtureResult> => {
  return { statusCode: 200, body: JSON.stringify({ greeting: `hello ${event.name ?? "world"}` }) };
};
