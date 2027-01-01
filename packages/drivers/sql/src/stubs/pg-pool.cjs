// Datsumi uses a single pg Client per worker; pg-pool is unused.
function UnsupportedPgPool() {
  throw new Error("Connection pooling is not supported by this PostgreSQL driver.");
}
module.exports = UnsupportedPgPool;
