// Tedious imports js-md4 eagerly for NTLM. Datsumi only uses SQL password authentication.
module.exports = function unsupportedNtlm() {
  throw new Error("NTLM authentication is not supported by this SQL Server driver.");
};
