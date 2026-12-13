// expect: no-restricted-globals
export const u = crypto.getRandomValues(new Uint32Array(1));
