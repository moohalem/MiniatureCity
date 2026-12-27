/** Chrome determinism harness (T8.2): parameters and Node-side record helpers. */
export { districtHashes, generatedHashes, type DistrictHashes } from './district.js';
export { checkParams, cliRunArgs, rainLog, DEFAULT_PARAMS, harnessConfig, harnessModules, paramsFromEnv, type CityParams, type HarnessParams } from './params.js';
export { browserRecordText, CHROME_PRODUCER, detailDifferences, type BrowserResult } from './record.js';
