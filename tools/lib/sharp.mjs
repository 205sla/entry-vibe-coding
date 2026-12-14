// The ESM entry uses import attributes, unavailable on Node 20.9.
// Both entry points expose the same API.
import { createRequire } from 'node:module';
export default createRequire(import.meta.url)('sharp');
