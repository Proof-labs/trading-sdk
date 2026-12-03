# Pearce TypeScript SDK DevNet test report

This report records a DevNet test run with TypeScript SDK 9.2.0 in a fresh container: about 1,000 transactions plus offline and failure-case checks. The findings were rechecked on SDK 10.1.0. The links below track later fixes and open work; they do not represent a new DevNet run.

## SDK findings

- `queryOpenOrders` omitted `clientOrderId` even when the response included it. [#401](https://github.com/Proof-labs/trading-sdk/pull/401) preserves the field.
- Reads lacked consistent deadlines, cancellation, and typed failures. [#556](https://github.com/Proof-labs/trading-sdk/issues/556) tracks the remaining legacy TypeScript reads.
- An order intended to be reduce-only opened a short. The tested SDK did not support `reduceOnly` or `maxSlippageBps` on `MarketOrder`; passing them had no effect. [#477](https://github.com/Proof-labs/trading-sdk/pull/477) added `reduceOnly` and `worstPrice`, an explicit price bound. The encoder can still silently drop unsupported or misspelled fields ([#557](https://github.com/Proof-labs/trading-sdk/issues/557)).
- SDK 9.2.0 ran against a newer DevNet protocol without a warning. `queryNodeVersion()` reports the answering node's version. The run did not establish a specific incompatibility; [#555](https://github.com/Proof-labs/trading-sdk/issues/555) tracks whether an automatic check is warranted.
- Out-of-range `seq` values wrapped: `2^64` became `0` and `-1` became `2^64 - 1`. [#465](https://github.com/Proof-labs/trading-sdk/pull/465) added range checks to the envelope helpers. The exported `signingMessage` helper is tracked separately in [#468](https://github.com/Proof-labs/trading-sdk/issues/468).

## Deployment findings

- DevNet rejected `SetUserMarketLeverage` with `unknown action_type: 0x16`. [#360](https://github.com/Proof-labs/trading-sdk/issues/360) documents the node admission finding and deferred ordinary-account support. The original deployment's rejection cause was not verified.
- The old README treated an empty `queryTriggerMarketConfigs()` response as evidence that triggers were disabled. [#409](https://github.com/Proof-labs/trading-sdk/pull/409) removed that API. [exchange#1730](https://github.com/Proof-labs/exchange/issues/1730) tracks the reported zero tick sizes and trigger refusals pending market IDs and exact outcomes.
- A malformed envelope returned HTTP 500, leaving the SDK without a final verdict. [api-gateway#326](https://github.com/Proof-labs/api-gateway/pull/326) changed undecodable client-supplied signed bytes to a definitive HTTP 400 refusal. [api-gateway#311](https://github.com/Proof-labs/api-gateway/issues/311) records the original response-classification problem.

## What held up

Encoded and signed bytes matched the conformance vectors exercised, and error decoding matched the expected results. The witness checks rejected the tampered inputs tested. Placement, cancellation, and amendment behaved as expected in the concurrency checks.
