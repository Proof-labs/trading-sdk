#![cfg(feature = "gateway")]
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::arithmetic_side_effects
)]

use base64::{engine::general_purpose::STANDARD, Engine as _};
use proof_trading_sdk::gateway::*;
use proof_trading_sdk::market_snapshot::BlockHeight;
use serde_json::{json, Value};
use std::{num::NonZeroU32, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    task::JoinHandle,
};

// Contract fixture only: a task-owned one-shot loopback server, never a real
// gateway/node. Captures exactly one request; no signing or exchange mutations.
async fn server(response: String, delay: Duration) -> (String, JoinHandle<Vec<u8>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        let (mut stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let mut bytes = Vec::new();
        loop {
            let mut chunk = [0u8; 2048];
            let n = stream.read(&mut chunk).await.unwrap();
            if n == 0 {
                break;
            }
            bytes.extend_from_slice(&chunk[..n]);
            assert!(bytes.len() <= 16_384);
            if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                let head = String::from_utf8(bytes[..end].to_vec()).unwrap();
                let length = head
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length: ")
                            .map(|n| n.parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                if bytes.len() >= end + 4 + length {
                    break;
                }
            }
        }
        tokio::time::sleep(delay).await;
        let _ = stream.write_all(response.as_bytes()).await;
        bytes
    });
    (format!("http://{addr}"), task)
}
fn response(status: u16, body: &str, headers: &str) -> String {
    format!("HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}", body.len())
}
async fn fixture(value: Value) -> (GatewayClient, JoinHandle<Vec<u8>>) {
    let (url, task) = server(response(200, &value.to_string(), ""), Duration::ZERO).await;
    (
        GatewayClient::new(&url, GatewayOptions::default()).unwrap(),
        task,
    )
}
fn market() -> NonZeroU32 {
    NonZeroU32::new(1).unwrap()
}
fn policy(version: u64) -> Value {
    json!([
        version,
        ([1u8; 32]),
        ([2u8; 32]),
        ([3u8; 32]),
        0,
        100_000,
        100_000,
        [
            [1, ([4u8; 32]), ([6u8; 32]), 6],
            [2, ([5u8; 32]), ([6u8; 32]), 6]
        ]
    ])
}
fn committed() -> Value {
    json!([
        1,
        15,
        "Committed",
        "Satisfied",
        policy(1),
        null,
        [
            15,
            1_000,
            "Fresh",
            "Fresh",
            [123, 990],
            999,
            0,
            2,
            [990, 950],
            [null, null],
            null,
            [123, 3_600_000, 3_600_000],
            "Fallback",
            1
        ]
    ])
}
fn encoded(value: Value) -> Value {
    json!({"data": STANDARD.encode(rmp_serde::to_vec(&value).unwrap())})
}

#[tokio::test]
async fn exact_signed_request_and_committed_execution_are_distinct_from_permission() {
    let bytes = b"synthetic signed envelope retained exactly";
    let hash = TxHash::of_signed_bytes(bytes);
    let (url, task) = server(
        response(
            200,
            &json!({"status":"error","txHash":hash.to_string(),"code":21,"height":17}).to_string(),
            "",
        ),
        Duration::ZERO,
    )
    .await;
    let options = GatewayOptions {
        api_key: Some("test-only-not-a-real-key".into()),
        ..GatewayOptions::default()
    };
    assert!(!format!("{options:?}").contains("test-only-not-a-real-key"));
    let client = GatewayClient::new(&url, options).unwrap();
    let result = client.submit_signed_bytes(bytes).await.unwrap();
    assert_eq!(
        result.outcome,
        SubmissionOutcome::Committed(CommittedReceipt {
            hash,
            height: BlockHeight::new(17).expect("a positive fixture height"),
            code: 21,
            log: String::new(),
            events: Vec::new(),
        })
    );
    let request = String::from_utf8(task.await.unwrap()).unwrap();
    assert!(request.starts_with("POST /exchange HTTP/1.1"));
    assert!(request.contains("x-api-key: test-only-not-a-real-key"));
    let body: Value = serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    assert_eq!(body.as_object().unwrap().len(), 1);
    assert_eq!(
        STANDARD.decode(body["action"].as_str().unwrap()).unwrap(),
        bytes
    );
}

#[tokio::test]
async fn submit_classifies_checktx_ambiguous_and_pre_admission_without_retry() {
    let bytes = b"retained exact bytes";
    let hash = TxHash::of_signed_bytes(bytes);
    for (body, expected) in [
        (
            json!({"status":"error","txHash":hash.to_string(),"code":21}),
            SubmissionOutcome::CheckTxRejected {
                hash,
                code: 21.try_into().unwrap(),
                log: String::new(),
            },
        ),
        (
            json!({"status":"pending","txHash":hash.to_string()}),
            SubmissionOutcome::Pending { hash },
        ),
        (
            json!({"status":"refused","error":"validation rejected","errorCode":"InvalidRequest"}),
            SubmissionOutcome::RejectedBeforeAdmission { hash, refusal: () },
        ),
    ] {
        let (client, task) = fixture(body).await;
        assert_eq!(
            client.submit_signed_bytes(bytes).await.unwrap().outcome,
            expected
        );
        task.await.unwrap();
    }
}

#[tokio::test]
async fn post_mismatch_or_malformed_result_retains_local_hash_and_hides_payload() {
    let bytes = b"signature-and-secret-looking-payload";
    let own = TxHash::of_signed_bytes(bytes);
    for (body, kind) in [
        (
            json!({"status":"ok","txHash":TxHash::from_bytes([9;32]).to_string(),"code":0,"height":1}),
            ErrorKind::HashMismatch,
        ),
        (
            json!({"status":"ok","txHash":own.to_string(),"code":0,"height":0}),
            ErrorKind::InvalidResponse,
        ),
        (
            json!({"status":"ok","code":0,"height":1}),
            ErrorKind::InvalidResponse,
        ),
        (
            json!({"status":"signature-and-secret-looking-payload"}),
            ErrorKind::InvalidResponse,
        ),
    ] {
        let (client, task) = fixture(body).await;
        let error = client.submit_signed_bytes(bytes).await.unwrap_err();
        assert_eq!(error.kind, kind);
        assert_eq!(error.reconcile_hash, Some(own));
        assert!(!format!("{error:?} {error}").contains("signature-and-secret-looking-payload"));
        task.await.unwrap();
    }
}

#[tokio::test]
async fn receipt_requires_hash_positive_height_and_exact_code() {
    let hash = TxHash::from_bytes([7; 32]);
    let (client, task) = fixture(json!({"result":{"hash":hash.to_string(),"height":"18446744073709551615","tx_result":{"code":0}}})).await;
    let receipt = client.committed_receipt(hash).await.unwrap();
    assert_eq!(receipt.height.get(), u64::MAX);
    assert_eq!(receipt.code, 0);
    assert!(String::from_utf8(task.await.unwrap())
        .unwrap()
        .starts_with(&format!("GET /v1/tx/{hash} HTTP/1.1")));
    for body in [
        json!({"result":{"hash":TxHash::from_bytes([8;32]).to_string(),"height":"1","tx_result":{"code":0}}}),
        json!({"result":{"hash":hash.to_string(),"height":"0","tx_result":{"code":0}}}),
        json!({"result":{"hash":hash.to_string(),"height":"01","tx_result":{"code":0}}}),
        json!({"result":{"hash":hash.to_string(),"height":"1","tx_result":{}}}),
        json!({"result":{"hash":hash.to_string(),"height":"1","tx_result":{"code":0}},"error":{"code":-1}}),
        json!({"error":{"code":-32603,"message":"not found yet"}}),
    ] {
        let (client, task) = fixture(body).await;
        assert!(client.committed_receipt(hash).await.is_err());
        task.await.unwrap();
    }
}

#[tokio::test]
async fn chain_identity_uses_gateway_status_and_real_chain_binding_and_time() {
    let value = json!({"result":{"node_info":{"network":"proof-fixture"},"sync_info":{
        "latest_block_height":"9007199254740993","latest_block_time":"2026-09-10T12:34:56.123456789Z","catching_up":false}}});
    let (client, task) = fixture(value.clone()).await;
    let chain = client.chain_identity().await.unwrap();
    assert_eq!(
        chain.chain_binding,
        proof_trading_sdk::market_snapshot::ChainBinding::of_network("proof-fixture")
            .expect("the fixture network binds a chain")
    );
    assert_eq!(chain.latest_height.get(), 9_007_199_254_740_993);
    assert_eq!(chain.latest_block_time_ms, 1_789_043_696_123);
    assert!(!chain.catching_up);
    assert!(String::from_utf8(task.await.unwrap())
        .unwrap()
        .starts_with("GET /v1/status HTTP/1.1"));
    for path in ["latest_block_height", "latest_block_time"] {
        let mut bad = value.clone();
        bad["result"]["sync_info"][path] = json!("not-a-value");
        let (client, task) = fixture(bad).await;
        assert_eq!(
            client.chain_identity().await.unwrap_err().kind,
            ErrorKind::InvalidResponse
        );
        task.await.unwrap();
    }
}

#[tokio::test]
async fn permissions_preserve_exact_typed_epoch_and_truthful_unavailability() {
    for wire in [
        committed(),
        json!([1, 9, "Unavailable", "Unavailable", null, null, null]),
        json!([
            1,
            15,
            "Unavailable",
            "Unavailable",
            null,
            [16, policy(1)],
            null
        ]),
        json!([
            1,
            15,
            "Committed",
            "Unavailable",
            policy(1),
            null,
            [
                15,
                1000,
                "Stale",
                "ExpiredSource",
                null,
                null,
                1 << 11,
                2,
                [null, null],
                [null, null],
                null,
                [null, 0, 3_600_000],
                "Fallback",
                1
            ]
        ]),
    ] {
        let (client, task) = fixture(encoded(wire.clone())).await;
        let read = client.oracle_permissions(market()).await.unwrap();
        assert_eq!(read.market, 1);
        assert_eq!(read.finalized_height, wire[1].as_u64().unwrap());
        if let Some(policy) = read.policy {
            assert_eq!(policy.sources[1].authority, [5u8; 32]);
        }
        assert!(String::from_utf8(task.await.unwrap())
            .unwrap()
            .starts_with("GET /v1/oracle/permissions/1 HTTP/1.1"));
    }
}

#[tokio::test]
async fn committed_verdict_decodes_all_fourteen_fields_with_evidence_and_last_good() {
    let wire = json!([
        1,
        15,
        "Committed",
        "Satisfied",
        policy(1),
        null,
        [
            15,
            1_000,
            "Fresh",
            "Fresh",
            [123, 990],
            999,
            0,
            2,
            [990, 950],
            [([1u8; 32]), ([2u8; 32])],
            [111, 900],
            [123, 3_600_000, 7_200_000],
            "Fallback",
            1
        ]
    ]);
    let (client, task) = fixture(encoded(wire)).await;
    let read = client.oracle_permissions(market()).await.unwrap();
    let v = read.verdict.unwrap();
    assert_eq!(v.faults, 0);
    assert_eq!(v.valid_sources, 2);
    assert_eq!(v.current_times, [Some(990), Some(950)]);
    assert_eq!(v.evidence, [Some([1u8; 32]), Some([2u8; 32])]);
    assert_eq!(
        v.last_good,
        Some(CertifiedPrice {
            price: 111,
            provider_time: 900,
        })
    );
    assert_eq!(v.anchor.price, Some(123));
    assert_eq!(v.anchor.covered_ms, 3_600_000);
    assert_eq!(v.anchor.required_ms, 7_200_000);
    assert_eq!(v.selected, Some(SelectedSource::Fallback));
    assert_eq!(v.diagnostics, 1);
    task.await.unwrap();
}

#[tokio::test]
async fn malformed_or_false_permission_evidence_never_decodes_as_healthy() {
    let mut cases = vec![
        json!({"market":1}),
        json!([1, 15]),
        json!([1, 15, "Unknown", "Unavailable", null, null, null]),
    ];
    let mut nine_slot = committed();
    let fields = nine_slot
        .as_array_mut()
        .expect("committed read is an array");
    fields.splice(2..2, [json!(10), json!(true)]);
    cases.push(nine_slot);
    for (index, replacement) in [
        (0, json!(2)),
        (1, json!(-1)),
        (2, json!("Legacy")),
        (3, json!("Unavailable")),
        (3, Value::Null),
        (4, Value::Null),
    ] {
        let mut bad = committed();
        bad[index] = replacement;
        cases.push(bad);
    }
    for (index, replacement) in [
        (0, json!(14)),
        (2, json!("Unpriceable")),
        (3, json!("MissingSource")),
        (4, Value::Null),
        (5, json!(1001)),
        (10, json!([0, 800])),
        (10, json!([111, 2_000])),
    ] {
        let mut bad = committed();
        bad[6][index] = replacement;
        cases.push(bad);
    }
    let mut same_authority = committed();
    same_authority[4][7][1][1] = json!(([4u8; 32]));
    cases.push(same_authority);
    let mut wrong_scale = committed();
    wrong_scale[4][7][1][3] = json!(8);
    cases.push(wrong_scale);
    let mut old_pending = committed();
    old_pending[5] = json!([15, policy(1)]);
    cases.push(old_pending);
    for case in cases {
        let (client, task) = fixture(encoded(case)).await;
        assert_eq!(
            client.oracle_permissions(market()).await.unwrap_err().kind,
            ErrorKind::InvalidResponse
        );
        task.await.unwrap();
    }
    let mut trailing = rmp_serde::to_vec(&committed()).unwrap();
    trailing.push(0);
    let (client, task) = fixture(json!({"data":STANDARD.encode(trailing)})).await;
    assert_eq!(
        client.oracle_permissions(market()).await.unwrap_err().kind,
        ErrorKind::InvalidResponse
    );
    task.await.unwrap();
}

#[tokio::test]
async fn enum_ordinals_maps_and_binary_strings_are_not_canonical_permission_reads() {
    let mut cases = Vec::new();
    for replacement in [json!(0), json!({"Unavailable":null})] {
        let mut value = json!([1, 9, "Unavailable", "Unavailable", null, null, null]);
        value[2] = replacement;
        cases.push(value);
    }
    for (index, replacement) in [
        (2, json!(0)),
        (2, json!({"Fresh":null})),
        (3, json!(15)),
        (3, json!({"Fresh":null})),
    ] {
        let mut value = committed();
        value[6][index] = replacement;
        cases.push(value);
    }
    for replacement in [json!(0), json!({"Satisfied":null})] {
        let mut value = committed();
        value[3] = replacement;
        cases.push(value);
    }
    for case in cases {
        let (client, task) = fixture(encoded(case)).await;
        assert!(
            client.oracle_permissions(market()).await.is_err(),
            "non-string enum accepted"
        );
        task.await.unwrap();
    }
    // Same bytes as the enum name, but MessagePack BIN rather than STR.
    let mut bytes = rmp_serde::to_vec(&json!([
        1,
        9,
        "Unavailable",
        "Unavailable",
        null,
        null,
        null
    ]))
    .expect("read encodes");
    let position = bytes
        .windows(12)
        .position(|w| w == b"\xabUnavailable")
        .expect("the encoded read carries the Unavailable string");
    bytes.splice(position..position + 1, [0xc4, 11]);
    let (client, task) = fixture(json!({"data":STANDARD.encode(bytes)})).await;
    assert!(client.oracle_permissions(market()).await.is_err());
    task.await.unwrap();
}

#[tokio::test]
async fn retry_after_retains_delay_absolute_date_invalid_and_duplicate_forms() {
    for (header, expected) in [
        ("Retry-After: 123\r\n", Some(RetryAfter::DelaySeconds(123))),
        (
            "Retry-After: Wed, 21 Oct 2015 07:28:00 GMT\r\n",
            Some(RetryAfter::At(
                httpdate::parse_http_date("Wed, 21 Oct 2015 07:28:00 GMT").unwrap(),
            )),
        ),
        (
            "Retry-After: 18446744073709551616\r\n",
            Some(RetryAfter::Invalid),
        ),
        ("Retry-After: nonsense\r\n", Some(RetryAfter::Invalid)),
        (
            "Retry-After: 1\r\nRetry-After: 2\r\n",
            Some(RetryAfter::Invalid),
        ),
        ("", None),
    ] {
        let (url, task) = server(
            response(429, "response body must not be disclosed", header),
            Duration::ZERO,
        )
        .await;
        let client = GatewayClient::new(&url, GatewayOptions::default()).unwrap();
        let error = client
            .submit_signed_bytes(b"opaque retained bytes")
            .await
            .unwrap_err();
        assert_eq!(error.kind, ErrorKind::HttpStatus(429));
        assert_eq!(error.retry_after, expected);
        assert!(error.reconcile_hash.is_some());
        assert!(!format!("{error:?}").contains("response body"));
        task.await.unwrap();
    }
}

#[tokio::test]
async fn timeout_and_lost_response_are_ambiguous_and_never_auto_resubmitted() {
    for response in [String::new(), response(200, "{}", "")] {
        let delay = if response.is_empty() {
            Duration::ZERO
        } else {
            Duration::from_millis(200)
        };
        let (url, task) = server(response, delay).await;
        let client = GatewayClient::new(
            &url,
            GatewayOptions {
                timeout: Duration::from_millis(25),
                ..GatewayOptions::default()
            },
        )
        .unwrap();
        let error = client.submit_signed_bytes(b"keep-me").await.unwrap_err();
        assert!(matches!(
            error.kind,
            ErrorKind::Transport | ErrorKind::Timeout
        ));
        assert_eq!(
            error.reconcile_hash,
            Some(TxHash::of_signed_bytes(b"keep-me"))
        );
        task.await.unwrap();
    }
}

#[tokio::test]
async fn total_deadline_includes_a_stalled_response_body_and_preserves_retry_after() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut request = Vec::new();
        while !request.windows(4).any(|part| part == b"\r\n\r\n") {
            let mut chunk = [0u8; 2048];
            let count = stream.read(&mut chunk).await.unwrap();
            assert!(count > 0, "client closed before sending request headers");
            request.extend_from_slice(&chunk[..count]);
            assert!(request.len() <= 16_384);
        }
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\nRetry-After: 7\r\nConnection: close\r\n\r\n{").await.unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
    });
    let client = GatewayClient::new(
        &url,
        GatewayOptions {
            timeout: Duration::from_millis(25),
            ..GatewayOptions::default()
        },
    )
    .unwrap();
    let error = client.chain_identity().await.unwrap_err();
    assert_eq!(error.kind, ErrorKind::Timeout);
    assert_eq!(error.retry_after, Some(RetryAfter::DelaySeconds(7)));
    task.await.unwrap();
}

#[tokio::test]
async fn bounded_body_and_redirect_refusal_do_not_leak_keys_or_follow_upstreams() {
    for response in [response(200,&"x".repeat(65),""),
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n41\r\nxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\r\n0\r\n\r\n".into()] {
        let (url,task)=server(response,Duration::ZERO).await;
        let client=GatewayClient::new(&url,GatewayOptions{max_response_bytes:64,..GatewayOptions::default()}).unwrap();
        assert_eq!(client.chain_identity().await.unwrap_err().kind,ErrorKind::BodyTooLarge);
        task.await.unwrap();
    }
    let (url, task) = server(
        response(302, "", "Location: http://127.0.0.1:9/internal\r\n"),
        Duration::ZERO,
    )
    .await;
    let client = GatewayClient::new(&url, GatewayOptions::default()).unwrap();
    assert_eq!(
        client.chain_identity().await.unwrap_err().kind,
        ErrorKind::HttpStatus(302)
    );
    task.await.unwrap();
}

#[test]
fn configuration_rejects_credential_urls_non_gateway_origins_and_unbounded_options() {
    for url in [
        "https://user:secret@example.test",
        "https://example.test/?token=secret",
        "https://example.test/#secret",
        "http://example.test",
        "http://localhost:9080",
        "https://example.test/v1",
        "file:///tmp/file",
        "not-a-url",
    ] {
        let error = GatewayClient::new(url, GatewayOptions::default()).unwrap_err();
        assert_eq!(error.kind, ErrorKind::InvalidConfiguration);
        assert!(!format!("{error:?}").contains("secret"));
    }
    for options in [
        GatewayOptions {
            timeout: Duration::ZERO,
            ..GatewayOptions::default()
        },
        GatewayOptions {
            timeout: Duration::from_secs(61),
            ..GatewayOptions::default()
        },
        GatewayOptions {
            max_response_bytes: 1_048_577,
            ..GatewayOptions::default()
        },
        GatewayOptions {
            api_key: Some("secret\r\ninjected: header".into()),
            ..GatewayOptions::default()
        },
    ] {
        assert!(GatewayClient::new("https://gateway.example.test", options).is_err());
    }
}

#[tokio::test]
async fn invalid_signed_input_is_rejected_before_network() {
    let client = GatewayClient::new("http://127.0.0.1:9", GatewayOptions::default()).unwrap();
    let too_long = proof_trading_sdk::market_snapshot::MAX_SIGNED_SUBMISSION_BYTES + 1;
    for bytes in [Vec::new(), vec![0; too_long]] {
        let error = client.submit_signed_bytes(&bytes).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::InvalidInput);
        assert_eq!(error.reconcile_hash, None);
    }
}

#[tokio::test]
async fn account_valuation_decodes_the_base64_msgpack_envelope() {
    let info = proof_trading_sdk::query::AccountInfo {
        balance: 1_000,
        positions: vec![],
        equity: 950,
        total_mm: 400,
        total_im: 500,
        margin_ratio_bps: 23_750,
        binding_scenario: vec![],
        fees_accrued: -5,
        volume_30d_micro_usdc: 12_345,
        cashout_equity: 940,
    };
    let data = STANDARD.encode(rmp_serde::to_vec(&info).unwrap());
    let (client, task) = fixture(json!({ "data": data })).await;

    let decoded = match client.account_valuation(&"a".repeat(40)).await {
        Ok(decoded) => decoded,
        Err(error) => panic!("expected a decoded valuation, got {error:?}"),
    };
    assert_eq!(decoded.balance, 1_000);
    assert_eq!(decoded.equity, 950);
    assert_eq!(decoded.margin_ratio_bps, 23_750);

    let request = String::from_utf8(task.await.unwrap()).unwrap();
    assert!(request.starts_with("POST /info HTTP/1.1\r\n"));
    assert!(
        request.contains("\"type\":\"clearinghouseState\""),
        "the valuation read goes through the gateway's /info surface"
    );
}

#[tokio::test]
async fn account_valuation_maps_the_missing_mark_envelope_to_a_typed_error() {
    let body = json!({
        "error": "query failed (path=\"account/ab\"): MissingMark: required account valuation mark unavailable (rc=-2)",
        "errorCode": "MissingMark",
    });
    let (url, task) = server(response(503, &body.to_string(), ""), Duration::ZERO).await;
    let client = GatewayClient::new(&url, GatewayOptions::default()).unwrap();

    let error = match client.account_valuation(&"a".repeat(40)).await {
        Err(error) => error,
        Ok(_) => panic!("the MissingMark envelope must map to a typed error"),
    };
    assert_eq!(
        error.kind,
        ErrorKind::MissingMark,
        "oracle unavailability is typed, not a generic HTTP failure"
    );
    let request = String::from_utf8(task.await.unwrap()).unwrap();
    assert!(request.contains("clearinghouseState"));
}

#[tokio::test]
async fn account_valuation_refuses_a_failed_status_even_with_a_data_envelope() {
    let data = STANDARD.encode(
        rmp_serde::to_vec(&proof_trading_sdk::query::AccountInfo {
            balance: 1,
            positions: vec![],
            equity: 1,
            total_mm: 0,
            total_im: 0,
            margin_ratio_bps: 0,
            binding_scenario: vec![],
            fees_accrued: 0,
            volume_30d_micro_usdc: 0,
            cashout_equity: 1,
        })
        .expect("a fixture account encodes"),
    );
    let body = json!({ "data": data }).to_string();
    for status in [500, 503] {
        let (url, task) = server(response(status, &body, ""), Duration::ZERO).await;
        let client = GatewayClient::new(&url, GatewayOptions::default())
            .expect("a local gateway URL is valid");
        let error = match client.account_valuation(&"a".repeat(40)).await {
            Err(error) => error,
            Ok(_) => panic!("a {status} response must not decode as a valuation"),
        };
        assert_eq!(
            error.kind,
            ErrorKind::HttpStatus(status),
            "only a MissingMark envelope is typed; every other failure keeps its status"
        );
        task.await.expect("the stub gateway answered once");
    }
}

#[tokio::test]
async fn account_valuation_rejects_non_hex_owners_before_any_request() {
    let client = GatewayClient::new("http://127.0.0.1:9", GatewayOptions::default()).unwrap();
    for user in [
        "nothex",
        "0xzz",
        "a".repeat(39).as_str(),
        "a".repeat(41).as_str(),
    ] {
        let error = match client.account_valuation(user).await {
            Err(error) => error,
            Ok(_) => panic!("a non-hex owner must be rejected before any request"),
        };
        assert_eq!(error.kind, ErrorKind::InvalidInput);
    }
}
