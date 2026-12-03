//! Feed lifecycle against a loopback WebSocket server.
#![cfg(feature = "ws")]
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::format_collect
)]

use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use proof_sdk_rs::{
    query_v2::OracleReason, AccountAuth, Address, FundingRate, LocalSigner, MarketFundingSnapshot,
    OraclePrice, OracleUnavailableReason, Signer, Subscription, WsClient, WsConfig, WsMessage,
};
use serde_json::Value;
use tokio::net::TcpListener;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;

const SNAPSHOT: &str = r#"{"asks":[[11,1,1]],"bids":[[10,2,1]],"channel":"orderbook","market":1,"snapshot":"initial","type":"snapshot"}"#;

async fn next(rx: &mut proof_sdk_rs::WsReceiver) -> WsMessage {
    timeout(Duration::from_secs(5), rx.recv())
        .await
        .expect("feed stalled")
        .expect("feed ended")
}

/// Read one client text frame as JSON.
async fn read_json(ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>) -> Value {
    loop {
        if let Message::Text(t) = ws.next().await.unwrap().unwrap() {
            return serde_json::from_str(&t).unwrap();
        }
    }
}

#[tokio::test]
async fn reconnects_and_resubscribes_after_a_drop() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        let mut seen = Vec::new();
        for round in 0..2 {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
            let sub = read_json(&mut ws).await;
            seen.push(sub);
            ws.send(Message::Text(SNAPSHOT.into())).await.unwrap();
            if round == 0 {
                ws.close(None).await.unwrap(); // drop the first connection
            } else {
                // Keep the second open until the client closes.
                while let Some(Ok(m)) = ws.next().await {
                    if m.is_close() {
                        break;
                    }
                }
            }
        }
        seen
    });

    let config = WsConfig::new(url).with_max_backoff(Duration::from_millis(50));
    let (client, mut rx) = WsClient::connect(config).await.unwrap();
    client.subscribe(Subscription::Orderbook(1)).unwrap();

    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookSnapshot { market: 1, .. }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::Disconnected { .. }
    ));
    assert!(matches!(next(&mut rx).await, WsMessage::Reconnected));
    let WsMessage::OrderbookSnapshot { book, .. } = next(&mut rx).await else {
        panic!("expected a fresh snapshot after reconnect")
    };
    assert_eq!(book.bids[0].price, 10);

    client.close();
    assert!(timeout(Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .is_none());

    let seen = server.await.unwrap();
    for sub in &seen {
        assert_eq!(sub["method"], "subscribe");
        assert_eq!(sub["params"]["channel"], "orderbook");
        assert_eq!(sub["params"]["market"], 1);
    }
    assert_ne!(
        seen[0]["id"], seen[1]["id"],
        "each subscribe gets a fresh id"
    );
}

#[tokio::test]
async fn a_401_at_reconnect_ends_the_feed() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        ws.close(None).await.unwrap();
        // Every later handshake is refused; count them.
        let mut refused = 0;
        while let Ok(Ok((mut tcp, _))) =
            timeout(Duration::from_millis(500), listener.accept()).await
        {
            let mut buf = [0u8; 1024];
            let _ = tcp.read(&mut buf).await;
            tcp.write_all(b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n")
                .await
                .unwrap();
            refused += 1;
        }
        refused
    });

    let config = WsConfig::new(url).with_max_backoff(Duration::from_millis(20));
    let (_client, mut rx) = WsClient::connect(config).await.unwrap();

    assert!(matches!(
        next(&mut rx).await,
        WsMessage::Disconnected { .. }
    ));
    let WsMessage::Disconnected { reason } = next(&mut rx).await else {
        panic!("expected the refused reconnect")
    };
    assert!(reason.contains("401"), "{reason}");
    assert!(timeout(Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .is_none());
    assert_eq!(server.await.unwrap(), 1, "no retry after a 401");
}

#[tokio::test]
async fn another_http_error_at_reconnect_keeps_retrying() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        ws.close(None).await.unwrap();
        // Refuse two handshakes, then let the third through.
        for _ in 0..2 {
            let (mut tcp, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = tcp.read(&mut buf).await;
            tcp.write_all(b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\n\r\n")
                .await
                .unwrap();
        }
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
    });

    let config = WsConfig::new(url).with_max_backoff(Duration::from_millis(20));
    let (client, mut rx) = WsClient::connect(config).await.unwrap();

    assert!(matches!(
        next(&mut rx).await,
        WsMessage::Disconnected { .. }
    ));
    for _ in 0..2 {
        let WsMessage::Disconnected { reason } = next(&mut rx).await else {
            panic!("expected a failed reconnect")
        };
        assert!(reason.contains("503"), "{reason}");
    }
    assert!(matches!(next(&mut rx).await, WsMessage::Reconnected));

    client.close();
    timeout(Duration::from_secs(5), server)
        .await
        .expect("server finished")
        .unwrap();
}

#[tokio::test]
async fn an_unanswered_subscribe_reconnects_and_resends() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        // First socket swallows the subscribe; the second answers it.
        let (tcp, _) = listener.accept().await.unwrap();
        let mut silent = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let first = read_json(&mut silent).await;
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let second = read_json(&mut ws).await;
        ws.send(Message::Text(SNAPSHOT.into())).await.unwrap();
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
        drop(silent);
        (first, second)
    });

    let config = WsConfig::new(url)
        .with_ping_interval(Duration::from_secs(60))
        .with_pong_timeout(Duration::from_millis(200))
        .with_max_backoff(Duration::from_millis(20));
    let (client, mut rx) = WsClient::connect(config).await.unwrap();
    client.subscribe(Subscription::Orderbook(1)).unwrap();

    let WsMessage::Disconnected { reason } = next(&mut rx).await else {
        panic!("expected a reconnect")
    };
    assert_eq!(reason, "subscribe unanswered");
    assert!(matches!(next(&mut rx).await, WsMessage::Reconnected));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookSnapshot { market: 1, .. }
    ));
    client.close();
    let (first, second) = server.await.unwrap();
    assert_eq!(
        first["params"], second["params"],
        "the same subscribe, re-sent"
    );
}

#[tokio::test]
async fn a_slow_but_moving_subscribe_queue_does_not_time_out() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        // Ack three subscribes one at a time, 150 ms apart: 450 ms in all,
        // past the 200 ms subscribe timeout, but each within 200 ms of the
        // last answer.
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let mut ids = Vec::new();
        for _ in 0..3 {
            ids.push(read_json(&mut ws).await["id"].clone());
        }
        for id in ids {
            tokio::time::sleep(Duration::from_millis(150)).await;
            let ack = serde_json::json!({"type": "subscribed", "id": id});
            ws.send(Message::Text(ack.to_string().into()))
                .await
                .unwrap();
        }
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
        timeout(Duration::from_millis(100), listener.accept())
            .await
            .is_err()
    });

    let config = WsConfig::new(url)
        .with_ping_interval(Duration::from_secs(60))
        .with_subscribe_timeout(Duration::from_millis(200))
        .with_max_backoff(Duration::from_millis(20));
    let (client, mut rx) = WsClient::connect(config).await.unwrap();
    for market in 1..=3 {
        client.subscribe(Subscription::Orderbook(market)).unwrap();
    }

    assert!(
        timeout(Duration::from_millis(900), rx.recv())
            .await
            .is_err(),
        "no reconnect while the gateway is still answering"
    );
    client.close();
    assert!(server.await.unwrap(), "only one connection");
}

#[tokio::test]
async fn data_alone_answers_a_subscribe() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        // Answer with the snapshot only, no ack, then stay quiet.
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        read_json(&mut ws).await;
        ws.send(Message::Text(SNAPSHOT.into())).await.unwrap();
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
        // A reconnect would show up as a second connection.
        timeout(Duration::from_millis(100), listener.accept())
            .await
            .is_err()
    });

    let config = WsConfig::new(url)
        .with_ping_interval(Duration::from_secs(60))
        .with_pong_timeout(Duration::from_millis(200))
        .with_max_backoff(Duration::from_millis(20));
    let (client, mut rx) = WsClient::connect(config).await.unwrap();
    client.subscribe(Subscription::Orderbook(1)).unwrap();

    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookSnapshot { market: 1, .. }
    ));
    assert!(
        timeout(Duration::from_millis(800), rx.recv())
            .await
            .is_err(),
        "no reconnect over several pong timeouts once data arrived"
    );
    client.close();
    assert!(server.await.unwrap(), "only one connection");
}

#[tokio::test]
async fn account_subscriptions_carry_a_verifiable_signature() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        read_json(&mut ws).await
    });

    let signer = Arc::new(LocalSigner::from_bytes(&[4; 32]));
    let owner = Address::from_public_key(&signer.public_key());
    let config =
        WsConfig::new(url).with_account_auth(AccountAuth::new(signer.clone(), "exchange-devnet-1"));
    let (client, _rx) = WsClient::connect(config).await.unwrap();
    client
        .subscribe(Subscription::AccountEvents(owner))
        .unwrap();

    let sub = timeout(Duration::from_secs(5), server)
        .await
        .unwrap()
        .unwrap();
    let p = &sub["params"];
    assert_eq!(p["channel"], "accountEvents");
    assert_eq!(p["owner"], owner.to_string());
    let ts = p["timestamp_ms"].as_u64().unwrap();

    let mut msg = b"ProofExchange-account-events-v1".to_vec();
    msg.extend_from_slice(&proof_sdk_rs::core::crypto::chain_id_from_string(
        "exchange-devnet-1",
    ));
    msg.extend_from_slice(owner.to_string().as_bytes());
    msg.extend_from_slice(&0_i64.to_be_bytes());
    msg.extend_from_slice(&ts.to_be_bytes());
    let sig = signer.try_sign(&msg).unwrap();
    let hex: String = sig.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(p["signature"], hex);
}

/// A refused subscription can be retried, and account events the snapshot
/// already holds are not delivered again.
#[tokio::test]
async fn a_refused_subscription_retries_and_the_snapshot_boundary_holds() {
    const OWNER: &str = "bdae2ddf5bde1e6a5be62bcd9e008106fca6dfd9";
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let first = read_json(&mut ws).await;
        let refuse = serde_json::json!({"type":"error","id":first["id"],"channel":"accountEvents","code":429,"error":"rate limited"});
        ws.send(Message::Text(refuse.to_string().into()))
            .await
            .unwrap();
        let second = read_json(&mut ws).await;
        let event = |height: u64| {
            serde_json::json!({"channel":"accountEvents","type":"fill","eventType":"deposited","owner":OWNER,"height":height,"txHash":format!("height-{height}-kind-block-event-0"),"txIndex":null,"eventIndex":0,"payload":{"owner":OWNER,"amount":"5","new_balance":"5"}}).to_string()
        };
        for frame in [
            serde_json::json!({"type":"subscribed","id":second["id"],"channel":"accountEvents"}).to_string(),
            serde_json::json!({"channel":"accountEvents","type":"snapshot","owner":OWNER,"account":{"data":"mgCQAAAAAJAAAAA="},"height":10,"snapshot":"initial"}).to_string(),
            event(10), // already in the snapshot
            event(11),
        ] {
            ws.send(Message::Text(frame.into())).await.unwrap();
        }
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
    });

    let owner: Address = OWNER.parse().unwrap();
    let (client, mut rx) = WsClient::connect(WsConfig::new(url)).await.unwrap();
    client
        .subscribe(Subscription::AccountEvents(owner))
        .unwrap();
    let m = next(&mut rx).await;
    assert!(
        matches!(m, WsMessage::Refused { subscription: Some(Subscription::AccountEvents(o)), code: Some(429), .. } if o == owner),
        "{m:?}"
    );
    client
        .subscribe(Subscription::AccountEvents(owner))
        .unwrap();
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::AccountSnapshot {
            height: Some(10),
            ..
        }
    ));
    let WsMessage::AccountEvent(e) = next(&mut rx).await else {
        panic!("expected the event after the snapshot")
    };
    assert_eq!(
        (e.height, e.tx_hash, e.tx_index, e.event_index),
        (11, None, None, Some(0))
    );
    client.close();
    server.await.unwrap();
}

/// A consumer that stops reading for longer than the pong timeout does not
/// lose a healthy socket: frames queued behind it count as proof of life.
#[tokio::test]
async fn a_slow_consumer_keeps_a_busy_socket() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        read_json(&mut ws).await;
        // Never answers a ping; just keeps the book busy.
        for _ in 0..80 {
            ws.send(Message::Text(SNAPSHOT.into())).await.unwrap();
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    });
    let config = WsConfig::new(url)
        .with_ping_interval(Duration::from_millis(50))
        .with_pong_timeout(Duration::from_millis(100))
        .with_buffer(1);
    let (client, mut rx) = WsClient::connect(config).await.unwrap();
    client.subscribe(Subscription::Orderbook(1)).unwrap();
    tokio::time::sleep(Duration::from_millis(400)).await;
    for i in 0..40 {
        let m = next(&mut rx).await;
        assert!(
            matches!(m, WsMessage::OrderbookSnapshot { .. }),
            "message {i}: {m:?}"
        );
    }
    client.close();
}

#[tokio::test]
async fn market_channel_drops_events_at_or_below_snapshot_height() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let sub = read_json(&mut ws).await;
        for frame in [
            serde_json::json!({"type":"subscribed","id":sub["id"],"channel":"market"}).to_string(),
            serde_json::json!({
                "channel": "market",
                "type": "snapshot",
                "snapshot": "initial",
                "market": 1,
                "height": 100,
                "oraclePrice": {
                    "status": "ok",
                    "price": 98_500_000_000_u64,
                    "publishTimeMs": 1_767_225_599_900_u64,
                    "reason": null,
                },
                "funding": {
                    "fundingRateBps": -3,
                    "fundingRate": -31_250,
                    "cumulativeFunding": -1_000,
                },
            })
            .to_string(),
            // Already included in snapshot: must be dropped.
            serde_json::json!({
                "channel": "market",
                "type": "oraclePrice",
                "market": 1,
                "height": 100,
                "status": "ok",
                "price": 98_500_000_000_u64,
                "publishTimeMs": 1_767_225_599_900_u64,
                "reason": null,
                "payload": {},
            })
            .to_string(),
            serde_json::json!({
                "channel": "market",
                "type": "funding",
                "market": 1,
                "height": 99,
                "fundingRateBps": -2,
                "cumulativeFunding": -900,
                "payload": {},
            })
            .to_string(),
            // Live events above snapshot height: must be delivered.
            serde_json::json!({
                "channel": "market",
                "type": "oraclePrice",
                "market": 1,
                "height": 101,
                "blockTimeMs": 1_767_225_600_500_u64,
                "status": "ok",
                "price": 98_600_000_000_u64,
                "publishTimeMs": 1_767_225_600_450_u64,
                "reason": null,
                "payload": {},
            })
            .to_string(),
            serde_json::json!({
                "channel": "market",
                "type": "oraclePrice",
                "market": 1,
                "height": 102,
                "status": "unavailable",
                "price": null,
                "publishTimeMs": null,
                "reason": "expired_source",
                "payload": {},
            })
            .to_string(),
            serde_json::json!({
                "channel": "market",
                "type": "funding",
                "market": 1,
                "height": 102,
                "fundingRateBps": -4,
                "fundingRate": -40_000,
                "cumulativeFunding": -1_400,
                "timestampMs": 1_767_225_601_000_u64,
                "payload": {},
            })
            .to_string(),
        ] {
            ws.send(Message::Text(frame.into())).await.unwrap();
        }
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
        sub
    });

    let (client, mut rx) = WsClient::connect(WsConfig::new(url)).await.unwrap();
    client.subscribe(Subscription::Market(1)).unwrap();

    let WsMessage::MarketSnapshot(snap) = next(&mut rx).await else {
        panic!("expected market snapshot")
    };
    assert_eq!(snap.market, 1);
    assert_eq!(snap.height, 100);
    assert_eq!(
        snap.oracle_price,
        Some(OraclePrice::Ok {
            price: 98_500_000_000,
            publish_time_ms: Some(1_767_225_599_900),
        })
    );
    assert_eq!(
        snap.funding,
        Some(MarketFundingSnapshot {
            funding_rate_bps: Some(-3),
            funding_rate: Some(FundingRate(-31_250)),
            cumulative_funding: Some(-1_000),
        })
    );

    let WsMessage::OraclePrice(ok) = next(&mut rx).await else {
        panic!("expected ok oracle price at height 101")
    };
    assert_eq!(ok.height, 101);
    assert_eq!(
        ok.oracle_price,
        OraclePrice::Ok {
            price: 98_600_000_000,
            publish_time_ms: Some(1_767_225_600_450),
        }
    );

    let WsMessage::OraclePrice(unavail) = next(&mut rx).await else {
        panic!("expected unavailable oracle price at height 102")
    };
    assert_eq!(unavail.height, 102);
    assert_eq!(
        unavail.oracle_price,
        OraclePrice::Unavailable {
            reason: Some(OracleUnavailableReason::Known(OracleReason::ExpiredSource)),
        }
    );

    let WsMessage::MarketFunding(funding) = next(&mut rx).await else {
        panic!("expected funding at height 102")
    };
    assert_eq!(
        (
            funding.height,
            funding.funding_rate_bps,
            funding.funding_rate,
            funding.cumulative_funding
        ),
        (102, -4, Some(FundingRate(-40_000)), -1_400)
    );

    client.close();
    let sub = server.await.unwrap();
    assert_eq!(sub["method"], "subscribe");
    assert_eq!(
        sub["params"],
        serde_json::json!({"channel": "market", "market": 1})
    );
}

#[tokio::test]
async fn orderbook_seq_gap_resubscribes_only_the_gapped_market() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let sub1 = read_json(&mut ws).await;
        let sub2 = read_json(&mut ws).await;

        let snap = |market: u32, height: u64, seq: u64, bid: u64| {
            serde_json::json!({
                "channel": "orderbook",
                "type": "snapshot",
                "snapshot": "initial",
                "market": market,
                "height": height,
                "seq": seq,
                "bids": [[bid, 2, 1]],
                "asks": [[bid + 1, 1, 1]],
            })
            .to_string()
        };
        let upd = |market: u32, height: u64, seq: u64, price: u64, last: bool| {
            let mut v = serde_json::json!({
                "channel": "orderbook",
                "type": "update",
                "market": market,
                "height": height,
                "seq": seq,
                "side": "bid",
                "price": price,
                "totalQuantity": 3,
                "orderCount": 1,
            });
            if last {
                v["last"] = serde_json::json!(true);
            }
            v.to_string()
        };

        for frame in [
            snap(1, 10, 5, 100),
            snap(2, 10, 20, 200),
            // Duplicate / already covered by snapshot: dropped without resubscribe.
            upd(1, 10, 5, 99, true),
            // Contiguous updates on both markets.
            upd(1, 11, 6, 101, true),
            upd(2, 11, 21, 201, true),
            // Gap on market 1 (6 -> 9), followed by another pre-resync update (10).
            upd(1, 12, 9, 102, false),
            upd(1, 12, 10, 103, true),
            // Market 2 stays contiguous and unaffected.
            upd(2, 12, 22, 202, true),
        ] {
            ws.send(Message::Text(frame.into())).await.unwrap();
        }

        // Expect a resubscribe for market 1 alone.
        let resub = read_json(&mut ws).await;
        for frame in [snap(1, 12, 12, 105), upd(1, 13, 13, 106, true)] {
            ws.send(Message::Text(frame.into())).await.unwrap();
        }
        while let Some(Ok(m)) = ws.next().await {
            if m.is_close() {
                break;
            }
        }
        (sub1, sub2, resub)
    });

    let (client, mut rx) = WsClient::connect(WsConfig::new(url)).await.unwrap();
    client.subscribe(Subscription::Orderbook(1)).unwrap();
    client.subscribe(Subscription::Orderbook(2)).unwrap();

    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookSnapshot {
            market: 1,
            height: Some(10),
            seq: Some(5),
            ..
        }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookSnapshot {
            market: 2,
            height: Some(10),
            seq: Some(20),
            ..
        }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookUpdate {
            market: 1,
            height: Some(11),
            seq: Some(6),
            last: true,
            ..
        }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookUpdate {
            market: 2,
            height: Some(11),
            seq: Some(21),
            last: true,
            ..
        }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookGap {
            market: 1,
            expected_seq: 7,
            received_seq: Some(9),
        }
    ));
    // Market 1's gapped deltas are suppressed; market 2 still advances.
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookUpdate {
            market: 2,
            height: Some(12),
            seq: Some(22),
            last: true,
            ..
        }
    ));
    // Then market 1's resync snapshot and contiguous update.
    let WsMessage::OrderbookSnapshot {
        market,
        height,
        seq,
        book,
    } = next(&mut rx).await
    else {
        panic!("expected market 1 resync snapshot")
    };
    assert_eq!((market, height, seq), (1, Some(12), Some(12)));
    assert_eq!(book.best_bid().unwrap().price, 105);

    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookUpdate {
            market: 1,
            height: Some(13),
            seq: Some(13),
            last: true,
            ..
        }
    ));

    client.close();
    let (_sub1, _sub2, resub) = server.await.unwrap();
    assert_eq!(resub["method"], "subscribe");
    assert_eq!(
        resub["params"],
        serde_json::json!({"channel": "orderbook", "market": 1})
    );
}

#[tokio::test]
async fn gapped_book_waits_for_a_snapshot_after_refusal_or_ack() {
    use serde_json::json;

    for refused in [true, false] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/ws", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
            let _ = read_json(&mut ws).await;
            let _ = read_json(&mut ws).await;
            let snapshot = |market| {
                json!({"channel":"orderbook","type":"snapshot","market":market,"seq":1,
                       "bids":[],"asks":[]})
            };
            let update = |market, seq| {
                json!({"channel":"orderbook","type":"update","market":market,"seq":seq,
                       "side":"bid","price":100,"totalQuantity":2,"orderCount":1})
            };
            for frame in [snapshot(1), snapshot(2), update(1, 3), update(1, 4)] {
                ws.send(Message::Text(frame.to_string().into()))
                    .await
                    .unwrap();
            }
            let resub = read_json(&mut ws).await;
            assert_eq!(resub["params"]["market"], 1);
            let reply = if refused {
                json!({"type":"error","id":resub["id"],"code":429,"error":"rate limited"})
            } else {
                json!({"type":"subscribed","id":resub["id"],"channel":"orderbook","snapshot":"resent"})
            };
            // A snapshot older than the gap cannot restore the book either.
            for frame in [reply, snapshot(1), update(1, 5), update(2, 2)] {
                ws.send(Message::Text(frame.to_string().into()))
                    .await
                    .unwrap();
            }
            while let Some(Ok(message)) = ws.next().await {
                if message.is_close() {
                    break;
                }
            }
        });

        let config = WsConfig::new(url)
            .with_subscribe_timeout(Duration::from_millis(500))
            .with_reconnect(false);
        let (client, mut rx) = WsClient::connect(config).await.unwrap();
        client.subscribe(Subscription::Orderbook(1)).unwrap();
        client.subscribe(Subscription::Orderbook(2)).unwrap();
        for market in [1, 2] {
            assert!(matches!(
                next(&mut rx).await,
                WsMessage::OrderbookSnapshot { market: got, .. } if got == market
            ));
        }
        assert!(matches!(
            next(&mut rx).await,
            WsMessage::OrderbookGap { market: 1, .. }
        ));
        if refused {
            assert!(matches!(
                next(&mut rx).await,
                WsMessage::Refused {
                    subscription: Some(Subscription::Orderbook(1)),
                    code: Some(429),
                    ..
                }
            ));
        }
        assert!(matches!(
            next(&mut rx).await,
            WsMessage::OrderbookUpdate {
                market: 2,
                seq: Some(2),
                ..
            }
        ));
        assert!(matches!(
            next(&mut rx).await,
            WsMessage::Disconnected { reason } if reason == "orderbook snapshot timeout for market 1"
        ));
        server.await.unwrap();
    }
}

#[tokio::test]
async fn a_missing_sequence_invalidates_only_a_sequenced_book() {
    use serde_json::json;

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let (tcp, _) = listener.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let _ = read_json(&mut ws).await;
        let _ = read_json(&mut ws).await;
        let snapshot = |market, seq| {
            json!({"channel":"orderbook","type":"snapshot","market":market,"seq":seq,
                   "bids":[],"asks":[]})
        };
        let update = |market| {
            json!({"channel":"orderbook","type":"update","market":market,
                   "side":"bid","price":100,"totalQuantity":2,"orderCount":1})
        };
        for frame in [
            snapshot(1, Some(1)),
            snapshot(2, None),
            update(1),
            update(2),
        ] {
            ws.send(Message::Text(frame.to_string().into()))
                .await
                .unwrap();
        }
        let retry = read_json(&mut ws).await;
        assert_eq!(retry["method"], "subscribe");
        assert_eq!(retry["params"]["market"], 1);
        ws.send(Message::Text(snapshot(1, Some(2)).to_string().into()))
            .await
            .unwrap();
        let _ = ws.next().await;
    });
    let (client, mut rx) = WsClient::connect(WsConfig::new(url)).await.unwrap();
    client.subscribe(Subscription::Orderbook(1)).unwrap();
    client.subscribe(Subscription::Orderbook(2)).unwrap();
    for market in [1, 2] {
        assert!(matches!(
            next(&mut rx).await,
            WsMessage::OrderbookSnapshot { market: got, .. } if got == market
        ));
    }
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookGap {
            market: 1,
            expected_seq: 2,
            received_seq: None
        }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookUpdate {
            market: 2,
            seq: None,
            ..
        }
    ));
    assert!(matches!(
        next(&mut rx).await,
        WsMessage::OrderbookSnapshot {
            market: 1,
            seq: Some(2),
            ..
        }
    ));
    client.close();
    server.await.unwrap();
}
