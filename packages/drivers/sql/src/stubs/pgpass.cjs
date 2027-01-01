// Disable implicit ~/.pgpass disk reads; credentials come only from Datsumi's CredentialService.
module.exports = function disabledPgpass(_connection, callback) {
  callback(undefined);
};
