# Wire protocol

One WebRTC connection carries one seat. `multiplayer-setup-service` introduces the two devices and then leaves. It never sees an input.

| Channel    | Delivery                       | Used for                                                          |
| ---------- | ------------------------------ | ----------------------------------------------------------------- |
| `reliable` | ordered, retransmitted         | greeting, layout, buttons, centering, heartbeats, private choices |
| `realtime` | unordered, never retransmitted | stick movement                                                    |

## Controller

1. The phone opens the connection and sends `"controller/1"`.
2. The display answers once with `layout/1`: `player`, `labels`, and optionally `sticks`, `tilt`, `haptics` and `realtime`.
3. The phone sends `pad/1` snapshots: `seq`, `held` (indices into `labels`) and, exactly if the layout has sticks, `axes`.
4. If the layout says `realtime`, the phone sends stick movement as `axes/1` (`seq`, `axes`) on the lossy channel.

Axes are whole percentages from -100 to 100: move x, move y, look x, look y. Right and down are positive.

### Ordering

`pad/1` and `axes/1` share one sequence. The display judges buttons and sticks separately: a snapshot updates the buttons if it is newer than the last snapshot, and the sticks only if it is newer than the last position from either channel. A tap that arrives late still counts. A stick never moves back.

### Loss and silence

- A press, a release and centering use the ordered channel, because losing one would leave a player stuck.
- While anything is held, the phone repeats a complete snapshot every 150 ms. This also repairs a lost stick sample.
- A display that hears nothing for 750 ms releases everything at its next check, at most 150 ms later. It does not wait for WebRTC to notice.
- When WebRTC reports an interruption, both sides release at once. The seat survives for 8 seconds. The phone forgets taps made meanwhile and then sends its current state.

### Compatibility

Readers ignore unknown fields. A phone that does not know `realtime` keeps sending snapshots. A display that never offered it never receives `axes/1`. A change that an older peer would misread needs a new message type.

## Private choices

1. The phone sends `"choices/1"`.
2. The display sends `choices/1` sheets: `player`, `revision`, `status`, `hint` and `items` with a `label` and `enabled`.
3. The phone answers with `choose/1`: `revision` and `index`.

Each sheet accepts one answer, for an enabled item of the current revision. Everything else is ignored. The sheet is copied field by field, so extra data on a game's card objects never leaves the display.

## Limits

16 buttons, 40 characters per label, 16 players, 100 choices, 50 characters per choice. Anything beyond them ends the connection on the phone, or is refused before a room opens on the display.
