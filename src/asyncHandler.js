'use strict';

// Express 4 does not forward rejected promises to error middleware.
module.exports = handler => (req, res, next) => handler(req, res, next).catch(next);
