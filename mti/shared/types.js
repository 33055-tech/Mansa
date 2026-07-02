// Compatibility shim so runtime imports like `require('@mti/shared/types')`
// resolve when using workspace packages or local development.
module.exports = require('./dist/types/index.js');
