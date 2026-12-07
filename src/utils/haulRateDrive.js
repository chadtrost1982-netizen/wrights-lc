import { createHaulRateDrive, isGraphClientConfigured } from "./oneDriveGraph.js";
import { setHaulDriveFactory } from "./haulRates.js";

setHaulDriveFactory(() => {
  if (!isGraphClientConfigured()) return null;
  return createHaulRateDrive();
});

export {
  loadSharedHaulBook,
  readCachedHaulBook,
  saveSharedHaulBook,
} from "./haulRates.js";
