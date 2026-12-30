// TennisFunction entry for GET /courts: wiring only (R14.2). Composition runs once per cold start, at import; it reads
// no environment, because the courts and caps are in the bundle.
import { buildListCourts } from "../../composition/listCourts";
import { logger } from "../shared/observability";
import { type ApiHandler, createListCourtsHandler } from "./createListCourtsHandler";

export const handler: ApiHandler = createListCourtsHandler({
  ...buildListCourts(),
  logger,
});
