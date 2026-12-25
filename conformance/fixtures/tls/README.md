# Test-only TLS certificate

`cert.pem` and `key.pem` serve the fake team server over `https://127.0.0.1` in the conformance tests
(missions never go over `http://`, loopback included: [the missions spec](../../../docs/spec/missions.md),
open question 3). The daemon under test trusts this certificate through `NODE_EXTRA_CA_CERTS`, for its own
process only. The key is public on purpose: never trust this certificate anywhere else.
