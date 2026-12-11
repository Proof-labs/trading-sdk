//! Node read-model (response) DTOs — re-exported from the shared `proof-wire`
//! crate so the SDK and the engine share one definition (no positional-wire
//! drift). Client representation that needs it wraps these.

pub use proof_wire::query::{
    AccountInfo, AccountStateInfo, BindingScenario, FundingInfo, LevelSummary, OrderbookSnapshot,
    PositionBrief,
};
pub use proof_wire::query_v2::{Account as AccountView, PositionSummary};
pub use proof_wire::query_v2::{
    AccountLedger, FinancialFormat, FinancialState, InsurancePool, LedgerPosition, MarketLedger,
};
pub use proof_wire::query_v2::{AuthorizedAgents, AUTHORIZED_AGENTS_LIMIT};
pub use proof_wire::query_v2::{InsuranceFundDirectory, InsuranceFundLedger, InsuranceFundState};
pub use proof_wire::types::FeeOverrideSeq;

/// The one ledger layout a version 2 financial read may project.
pub const FINANCIAL_STATE_FORMAT: FinancialFormat = FinancialFormat(3);
/// Most accounts and most markets a financial read selects.
pub const FINANCIAL_STATE_SELECTION_LIMIT: usize = 8;
/// Most positions a financial read returns across all its accounts.
pub const FINANCIAL_STATE_POSITIONS_LIMIT: usize = 2048;
/// Most fee tiers a market carries in a financial read.
pub const FINANCIAL_STATE_FEE_TIERS_LIMIT: usize = 16;

/// Decode the map-encoded version 2 financial read
/// (`GET /v2/financial/state`) and check it with
/// [`validate_financial_state`]. A positional v1 response is refused.
///
/// The second value is whether the node reported each account's
/// `fee_override_seq`. A node that predates the field omits it, and the
/// account's `fee_override_seq` then reads `None` although the chain may hold
/// one; a reported `None` means no `SetAccountFeeOverride` was ever accepted.
///
/// # Errors
/// Returns an error for malformed MessagePack, an incompatible shape, a
/// response where some accounts carry `fee_override_seq` and others do not,
/// or a failed validation.
pub fn decode_financial_state(bytes: &[u8]) -> Result<(FinancialState, bool), String> {
    use rmpv::Value;

    let Value::Map(fields) =
        crate::msgpack::checked_value(bytes).map_err(|error| error.to_string())?
    else {
        return Err("financial state v2 must be a MessagePack map".into());
    };
    let accounts = fields
        .iter()
        .find(|(key, _)| key.as_str() == Some("accounts"))
        .and_then(|(_, accounts)| accounts.as_array())
        .ok_or("financial state v2 accounts must be a list")?;
    let mut reported = None;
    for account in accounts {
        let Value::Map(account) = account else {
            return Err("financial state v2 account must be a MessagePack map".into());
        };
        let has_seq = account
            .iter()
            .any(|(key, _)| key.as_str() == Some("fee_override_seq"));
        if *reported.get_or_insert(has_seq) != has_seq {
            return Err(
                "financial state v2 reports fee_override_seq for only some accounts".into(),
            );
        }
    }
    let view: FinancialState = rmp_serde::from_slice(bytes).map_err(|error| error.to_string())?;
    validate_financial_state(&view).map_err(String::from)?;
    Ok((view, reported.unwrap_or(false)))
}

/// Check the selection-independent shape of a version 2 financial read:
/// format 3; a finalized time once a block is finalized; 1 to 8 accounts in
/// ascending owner order, each holding at most one position per market, in
/// ascending market order; 1 to 8 markets in ascending id order with at most
/// 16 fee tiers each; at most 2048 positions in all; and exactly one
/// insurance pool per selected market pool, in ascending order.
///
/// Raw finalized ledger facts: no oracle price, equity, margin or withdrawal
/// verdict.
pub fn validate_financial_state(view: &FinancialState) -> Result<(), &'static str> {
    if view.format != FINANCIAL_STATE_FORMAT {
        return Err("financial state v2 format");
    }
    if view.finalized_height > 0 && view.finalized_time_ms == 0 {
        return Err("financial state v2 finalized time");
    }
    let accounts = &view.accounts;
    if accounts.is_empty()
        || accounts.len() > FINANCIAL_STATE_SELECTION_LIMIT
        || accounts
            .windows(2)
            .any(|pair| pair[0].owner >= pair[1].owner)
    {
        return Err("financial state v2 account coverage or order");
    }
    if accounts.iter().any(|account| {
        account
            .positions
            .windows(2)
            .any(|pair| pair[0].market >= pair[1].market)
    }) {
        return Err("financial state v2 position order");
    }
    let positions = accounts
        .iter()
        .map(|account| account.positions.len())
        .sum::<usize>();
    if positions > FINANCIAL_STATE_POSITIONS_LIMIT {
        return Err("financial state v2 total positions");
    }
    let markets = &view.markets;
    if markets.is_empty()
        || markets.len() > FINANCIAL_STATE_SELECTION_LIMIT
        || markets
            .windows(2)
            .any(|pair| pair[0].market >= pair[1].market)
    {
        return Err("financial state v2 market coverage or order");
    }
    if markets
        .iter()
        .any(|market| market.fee_tiers.len() > FINANCIAL_STATE_FEE_TIERS_LIMIT)
    {
        return Err("financial state v2 fee tiers");
    }
    let pools: std::collections::BTreeSet<u8> =
        markets.iter().map(|market| market.pool_id).collect();
    if !view
        .insurance_pools
        .iter()
        .map(|pool| pool.pool_id)
        .eq(pools)
    {
        return Err("financial state v2 insurance coverage or order");
    }
    Ok(())
}

/// Decode the map-encoded account valuation; positional v1 responses are refused.
///
/// Older v2 responses decode with an empty `orders` placeholder. Use
/// [`decode_account_view_with_orders`] if you need to tell whether orders
/// were reported.
///
/// # Errors
/// Returns an error for malformed MessagePack or an incompatible account shape.
pub fn decode_account_view(bytes: &[u8]) -> Result<AccountView, String> {
    decode_account_view_with_orders(bytes).map(|(account, _)| account)
}

/// Decode an account and report whether the node included its `orders` field.
///
/// # Errors
/// Returns an error for malformed MessagePack or an incompatible account shape.
pub fn decode_account_view_with_orders(bytes: &[u8]) -> Result<(AccountView, bool), String> {
    use rmpv::Value;

    let Value::Map(mut fields) =
        crate::msgpack::checked_value(bytes).map_err(|error| error.to_string())?
    else {
        return Err("account v2 must be a MessagePack map".into());
    };
    if fields.iter().any(|(key, _)| key.as_str() == Some("orders")) {
        return rmp_serde::from_slice(bytes)
            .map(|account| (account, true))
            .map_err(|error| error.to_string());
    }

    // Remove this legacy adaptation once all supported gateways serve the
    // v2 account shape with orders. Present but invalid orders always fail.
    fields.push((Value::from("orders"), Value::Array(Vec::new())));
    let mut normalized = Vec::new();
    rmpv::encode::write_value(&mut normalized, &Value::Map(fields))
        .map_err(|error| error.to_string())?;
    rmp_serde::from_slice(&normalized)
        .map(|account| (account, false))
        .map_err(|error| error.to_string())
}

/// Validate the canonical account binding using the wire's sole address derivation.
pub fn insurance_fund_owner_matches(fund: &InsuranceFundLedger) -> bool {
    use proof_wire::crypto::{derive_vault, Vault};
    fund.owner.0 == *derive_vault(Vault::Insurance(fund.pool_id)).as_bytes()
}

fn validate_insurance_fund_ledger(fund: &InsuranceFundLedger) -> Result<(), &'static str> {
    if !insurance_fund_owner_matches(fund) {
        return Err("insurance fund owner does not match pool");
    }
    if i128::from(fund.cash).checked_sub(i128::from(fund.debt)) != Some(i128::from(fund.net_cash)) {
        return Err("insurance net cash does not match cash minus debt");
    }
    Ok(())
}

/// Validate the complete finite directory for all language bindings.
pub fn validate_insurance_fund_directory(
    view: &InsuranceFundDirectory,
) -> Result<(), &'static str> {
    if view.funds.len() > 256 {
        return Err("insurance fund directory bound");
    }
    let mut previous = None;
    for fund in &view.funds {
        validate_insurance_fund_ledger(fund)?;
        if previous.is_some_and(|pool| pool >= fund.pool_id)
            || (!fund.registered && !fund.stored_ledger)
        {
            return Err("insurance fund directory ordering or presence");
        }
        previous = Some(fund.pool_id);
    }
    Ok(())
}

/// Validate the bounded display preview, never authorization to execute an exit.
pub fn validate_insurance_fund_state(view: &InsuranceFundState) -> Result<(), &'static str> {
    use proof_wire::query_v2::{InsurancePositionNotional, INSURANCE_FUND_POSITIONS_LIMIT};
    validate_insurance_fund_ledger(&view.fund)?;
    if view.positions.len() > INSURANCE_FUND_POSITIONS_LIMIT
        || (!view.positions_complete && view.positions.len() != INSURANCE_FUND_POSITIONS_LIMIT)
    {
        return Err("insurance positions completeness");
    }
    let mut previous = 0;
    for position in &view.positions {
        if position.market <= previous || position.size == 0 || position.sz_decimals > 37 {
            return Err("insurance position ordering, quantity or decimals");
        }
        previous = position.market;
        if let InsurancePositionNotional::Priced {
            reference_price,
            notional_micro_usdc,
        } = &position.notional
        {
            let expected = u128::from(*reference_price)
                .checked_mul(u128::from(position.size))
                .zip(10u128.checked_pow(u32::from(position.sz_decimals)))
                .and_then(|(product, scale)| product.checked_div(scale));
            if *reference_price == 0
                || expected.map(|e| e.to_string()).as_ref() != Some(&notional_micro_usdc.0)
            {
                return Err("insurance notional is not the exact canonical floor amount");
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod insurance_validation_tests {
    use super::*;
    use proof_wire::crypto::{derive_vault, Vault};
    use proof_wire::query_v2::{Address, Side};
    use proof_wire::query_v2::{
        InsuranceFundPosition, InsurancePositionNotional, NotionalMicroUsdc,
        INSURANCE_FUND_POSITIONS_LIMIT,
    };
    use proof_wire::types::InsurancePoolId;

    fn state() -> InsuranceFundState {
        InsuranceFundState {
            finalized_height: 1,
            finalized_time_ms: 2,
            fund: InsuranceFundLedger {
                pool_id: InsurancePoolId(7),
                owner: Address(*derive_vault(Vault::Insurance(InsurancePoolId(7))).as_bytes()),
                registered: false,
                stored_ledger: true,
                cash: 23,
                debt: 29,
                net_cash: -6,
            },
            positions: vec![InsuranceFundPosition {
                market: 1,
                side: Side::Sell,
                size: 7,
                sz_decimals: 1,
                notional: InsurancePositionNotional::Priced {
                    reference_price: 13,
                    notional_micro_usdc: NotionalMicroUsdc("9".into()),
                },
            }],
            positions_complete: true,
        }
    }

    #[test]
    fn shared_fund_validation_rejects_bad_ledger_and_position_facts() {
        let original = state();
        assert_eq!(validate_insurance_fund_state(&original), Ok(()));
        for mutation in 0..8 {
            let mut value = original.clone();
            match mutation {
                0 => value.fund.owner = Address([0; 20]),
                1 => value.fund.net_cash += 1,
                2 => value.positions[0].market = 0,
                3 => value.positions[0].size = 0,
                4 => value.positions[0].sz_decimals = 38,
                5 => value.positions.push(value.positions[0].clone()),
                6 => value.positions_complete = false,
                _ => {
                    value.positions =
                        vec![value.positions[0].clone(); INSURANCE_FUND_POSITIONS_LIMIT + 1]
                }
            }
            assert!(
                validate_insurance_fund_state(&value).is_err(),
                "mutation {mutation}"
            );
        }
        for amount in [
            "09",
            "10",
            "-9",
            "9.0",
            "340282366920938463463374607431768211456",
        ] {
            let mut value = original.clone();
            if let InsurancePositionNotional::Priced {
                notional_micro_usdc,
                ..
            } = &mut value.positions[0].notional
            {
                notional_micro_usdc.0 = amount.into();
            }
            assert!(validate_insurance_fund_state(&value).is_err());
        }
        let mut value = original;
        value.positions = (1..=INSURANCE_FUND_POSITIONS_LIMIT)
            .map(|market| {
                let mut item = value.positions[0].clone();
                item.market = market as u32;
                item
            })
            .collect();
        value.positions_complete = false;
        assert_eq!(validate_insurance_fund_state(&value), Ok(()));
    }

    #[test]
    fn directory_requires_canonical_sorted_present_ledgers() {
        let fund = state().fund;
        let mut value = InsuranceFundDirectory {
            finalized_height: 1,
            finalized_time_ms: 2,
            funds: vec![fund.clone()],
        };
        assert_eq!(validate_insurance_fund_directory(&value), Ok(()));
        value.funds.push(fund);
        assert!(validate_insurance_fund_directory(&value).is_err());
        value.funds.pop();
        value.funds[0].stored_ledger = false;
        assert!(validate_insurance_fund_directory(&value).is_err());
    }
}
