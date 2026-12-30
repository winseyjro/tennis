// R5.9 violation: frontend code imports a file under infrastructure/ (here a fixture with no imports).
import { handler } from "../../../../../../infrastructure/test/fixtures/handler";
export const value = handler;
