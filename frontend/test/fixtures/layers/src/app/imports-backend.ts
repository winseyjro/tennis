// R5.9 violation: frontend code imports a file under backend/ (here a leaf from the backend's own fixtures).
import { leaf } from "../../../../../../backend/test/fixtures/layers/src/domain/leaf";
export const value = leaf;
