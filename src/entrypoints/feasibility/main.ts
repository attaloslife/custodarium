import {
  deleteFeasibilityDatabase,
  readSurvivalBlob,
  runStorageFeasibility,
  storeSurvivalBlob,
} from '../../feasibility/storage';
import {
  readZip64FromBase64,
  runCompressedZip64Write,
  runLargeStoredZip64Archive,
} from '../../feasibility/zip64';

declare global {
  interface Window {
    __custodariumFeasibility: {
      storage: typeof runStorageFeasibility;
      storeSurvivalBlob: typeof storeSurvivalBlob;
      readSurvivalBlob: typeof readSurvivalBlob;
      deleteDatabase: typeof deleteFeasibilityDatabase;
      compressedZip64Write: typeof runCompressedZip64Write;
      largeStoredZip64Archive: typeof runLargeStoredZip64Archive;
      readZip64: typeof readZip64FromBase64;
    };
  }
}

window.__custodariumFeasibility = {
  storage: runStorageFeasibility,
  storeSurvivalBlob,
  readSurvivalBlob,
  deleteDatabase: deleteFeasibilityDatabase,
  compressedZip64Write: runCompressedZip64Write,
  largeStoredZip64Archive: runLargeStoredZip64Archive,
  readZip64: readZip64FromBase64,
};

const status = document.getElementById('status');
if (status) {
  status.textContent = 'Ready for automated feasibility checks.';
}
