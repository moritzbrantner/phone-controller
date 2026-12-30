# 1. Send stick movement on the lossy channel

Stick positions used to travel on the ordered channel with the buttons, one message per pointer event. On a busy Wi-Fi, one lost packet then delays every later position until it is retransmitted, although the newest position makes the lost one worthless.

Sticks now use the existing `realtime` channel with at most one sample per frame. Buttons, centering and heartbeats stay on the ordered channel, because each of them matters on its own.

We rejected sending complete snapshots on the lossy channel. A short tap could be lost entirely, or overtaken by a later snapshot that no longer contains it.

The cost is a second message type and separate ordering rules for sticks and buttons. `tests/network.test.ts` checks those rules against generated loss, delay and reordering. `node scripts/latency.mts` measures the effect over a real WebRTC connection whose datagrams pass through a lossy relay.

## Measured effect

Age of the stick position a game sees, on 30 December 2026: 10 ms delay each way, three alternating rounds of five seconds, median round. The range covers the rounds.

| Datagrams lost | Channel |   p50 |    p95 | p95 range  |
| -------------: | ------- | ----: | -----: | ---------- |
|            10% | ordered | 46 ms | 243 ms | 153-481 ms |
|            10% | lossy   | 25 ms | 109 ms | 67-111 ms  |

At 0, 2 and 5% the ranges overlap, so this run shows no difference there. The computer was busy and paused the relay itself for up to 1.4 seconds, which hides small effects. Repeat it on an idle one before quoting a number.
