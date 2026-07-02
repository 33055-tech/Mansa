// Compatibility shim for incorrect relative imports that expect a local
// `backend/shared/src/types` path. Redirect to the compiled shared types.
module.exports = require('../../../shared/dist/types/index.js');
