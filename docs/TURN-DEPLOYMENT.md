# TURN Server Deployment & Operations Guide

This guide covers deploying `coturn` alongside Pulse Arena using [deploy/coturn/docker-compose.yml](../deploy/coturn/docker-compose.yml) and [deploy/coturn/turnserver.conf](../deploy/coturn/turnserver.conf) so WebRTC peers across restrictive NATs and mobile networks can connect reliably.

---

## 1. Prerequisites & Configuration

1. **Dedicated host or VM with a public IPv4 address** (and DNS A/AAAA record such as `turn.example.com`).
2. **Valid TLS certificate** for your TURN domain (e.g., Let's Encrypt `fullchain.pem` and `privkey.pem`), mounted at `/etc/coturn/certs/fullchain.pem` and `/etc/coturn/certs/privkey.pem`.
   - `turnserver.conf` disables legacy TLS (`no-tlsv1`, `no-tlsv1_1`) so TURNS on port `5349` requires TLS 1.2+.
3. **Shared HMAC secret**:
   - Generate a high-entropy secret (`openssl rand -hex 32`).
   - Set it as `static-auth-secret` in `deploy/coturn/turnserver.conf`.
   - Set the identical value as `PULSE_TURN_SHARED_SECRET` in Pulse Arena's environment (see [.env.example](../.env.example)).
   - Never expose `PULSE_TURN_SHARED_SECRET` to browsers; `TurnCredentialService` ([server/sessionControl/TurnCredentialService.ts](../server/sessionControl/TurnCredentialService.ts)) uses it only on the server to mint time-limited HMAC-SHA1 credentials (`PULSE_TURN_TTL_SECONDS`, default `300`).
4. **Production Pulse Arena flags**:
   ```env
   NODE_ENV=production
   PULSE_REQUIRE_TLS=1
   PULSE_ALLOW_DEV_CREATOR=0
   PULSE_ICE_DEV_MODE=0
   PULSE_TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp
   PULSE_TURN_SHARED_SECRET=<same-secret-as-coturn>
   PULSE_TURN_TTL_SECONDS=300
   ```

---

## 2. Firewall Rules (Why Opening Only Port 3478 Is Insufficient)

You **must** allow all four port groups below in your cloud security group / VPC NACL / host firewall (`ufw`, `iptables`, `nftables`):

| Port / Range | Protocol | Purpose | Direction |
|---|---|---|---|
| `3478` | UDP | STUN & TURN control/signaling (`Allocate`, `Refresh`, `CreatePermission`) + UDP relay ingress | Inbound (any) |
| `3478` | TCP | TURN over TCP fallback when UDP 3478 is blocked | Inbound (any) |
| `5349` | TCP | **TURNS** (TURN over TLS 1.2+), required for restrictive enterprise/campus/carrier networks that inspect or block plain STUN/TURN | Inbound (any) |
| `49152-49252` | UDP | **TURN media/data relay port pool** (`min-port=49152`, `max-port=49252`) | Inbound & Outbound |

### Why opening only port `3478` fails

TURN splits **control signaling** from **relayed media/data**:

1. A client authenticates and sends a TURN `Allocate` request to port `3478` (or `5349/tcp`).
2. `coturn` allocates a **fresh ephemeral UDP relay port** from `min-port..max-port` (`49152–49252`) on the TURN server and returns that relayed transport address (`typ relay`) to the client, which then exchanges it with the remote peer via ICE.
3. All actual WebRTC DTLS/SRTP/SCTP traffic between the relayed peer and the remote peer flows **to and from that allocated port in `49152–49252/udp`**, not port `3478`.

If `49152–49252/udp` is firewalled, STUN binding and TURN `Allocate` on `3478` appear to succeed, but ICE connectivity checks fail or time out once packets try to traverse the relayed port.

Example `ufw` rules:
```sh
sudo ufw allow 3478/udp
sudo ufw allow 3478/tcp
sudo ufw allow 5349/tcp
sudo ufw allow 49152:49252/udp
```

---

## 3. NAT, `external-ip`, and Docker Networking

### Cloud VM 1:1 NAT (`external-ip`)
Most cloud VMs (AWS EC2, GCP Compute Engine, Azure VMs) assign a private RFC1918 IP to the OS network interface while mapping a public IP at the cloud gateway. Set `external-ip` in `deploy/coturn/turnserver.conf` using the `PUBLIC/PRIVATE` format:

```ini
external-ip=203.0.113.10/10.0.1.25
```

- Without `external-ip=YOUR_PUBLIC_IP/YOUR_PRIVATE_IP`, `coturn` advertises the unroutable private IP in `XOR-RELAYED-ADDRESS` responses and external peers cannot reach the relay.
- If the host NIC directly owns the public IP (no 1:1 NAT), omit the `/PRIVATE_IP` suffix (`external-ip=YOUR_PUBLIC_IP`) or comment it out.

### `network_mode: host` vs. Docker Bridge Mode
`deploy/coturn/docker-compose.yml` uses `network_mode: host` by default because:
- Docker's bridge userland proxy and iptables DNAT across 101+ UDP relay ports (`49152-49252/udp`) add per-packet NAT overhead, memory pressure on `nf_conntrack`, and slow container startup.
- If you must use bridge networking (e.g., on Docker Desktop), comment out `network_mode: host` and uncomment the `ports:` block in `deploy/coturn/docker-compose.yml`.

### `no-loopback-peers` & `no-multicast-peers` (Dev vs. Prod)
- **Production**: Keep both `no-multicast-peers` and `no-loopback-peers` enabled so untrusted TURN clients cannot relay traffic to `127.0.0.1` or multicast addresses (SSRF protection).
- **Local development**: If testing both peers on `127.0.0.1` through a local `coturn` container, temporarily comment out `no-loopback-peers`. Never deploy that change to production.

---

## 4. Starting & Verifying the Deployment

1. Place your TLS certificate files in `./certs/fullchain.pem` and `./certs/privkey.pem` (and uncomment the `/etc/coturn/certs` mount in `deploy/coturn/docker-compose.yml`, or mount `/etc/letsencrypt/live/turn.example.com`).
2. Update `realm`, `external-ip`, and `static-auth-secret` in `deploy/coturn/turnserver.conf`.
3. Launch coturn:
   ```sh
   cd deploy/coturn
   docker compose up -d
   docker compose logs -f coturn
   ```
4. Verify ICE gathering and `relay` candidate allocation using a trickle-ICE test or a Pulse Arena session with `selectedCandidateType: "relay"` reported in `ClientTelemetryReportSchema`.

---

## 5. Secret Rotation Without Downtime

Because `TurnCredentialService` signs ephemeral usernames with `PULSE_TURN_SHARED_SECRET` for `PULSE_TURN_TTL_SECONDS` (default `300s`) and `coturn` caches nonces for `stale-nonce=600` seconds, swapping the secret abruptly on both sides will break in-flight ICE negotiations and TURN refreshes.

Use a **two-step overlap window**:

1. **Generate the new secret**:
   ```sh
   openssl rand -hex 32
   ```
2. **Add the new secret alongside the old one in `deploy/coturn/turnserver.conf`** (`coturn` accepts multiple `static-auth-secret` lines simultaneously):
   ```ini
   static-auth-secret=<OLD_SECRET>
   static-auth-secret=<NEW_SECRET>
   ```
3. **Reload `coturn`** without dropping active allocations (or restart during low traffic if reload is unavailable):
   ```sh
   docker compose kill -s SIGHUP coturn
   ```
4. **Update `PULSE_TURN_SHARED_SECRET`** on the Pulse Arena server to `<NEW_SECRET>` and restart/roll the Node.js process. New sessions immediately receive credentials signed with `<NEW_SECRET>`, while existing peers finish using `<OLD_SECRET>`.
5. **Wait at least `PULSE_TURN_TTL_SECONDS + stale-nonce` (`300s + 600s = 15 minutes`)** so every credential signed with `<OLD_SECRET>` has expired.
6. **Remove `<OLD_SECRET>` from `deploy/coturn/turnserver.conf`** and reload `coturn` again (`SIGHUP`).

---

## 6. Log Scrubbing & Observability

### Application-Side Scrubbing & Metrics
- **Log scrubbing**: `SessionMetrics.log()` ([server/sessionControl/SessionMetrics.ts](../server/sessionControl/SessionMetrics.ts)) passes all metadata through `scrubLogValue` ([shared/session/protocol.ts](../shared/session/protocol.ts)), redacting keys matching `/(token|credential|password|secret)/i` and stripping `a=candidate:` and `c=` lines from any logged SDP text.
- **Key metrics to watch in `SessionMetrics.snapshot()`**:
  - `turnIssued` vs. `turnRefused` (`turnRefused > 0` indicates missing `PULSE_TURN_SHARED_SECRET` while `PULSE_TURN_URLS` is set).
  - `iceRestarts` spike (indicates transient network drops or firewall issues on `49152–49252/udp`).
  - `selectedCandidateTypes` (`host`, `srflx`, `prflx`, `relay`, `unknown`) and `iceStates` (`connected` / `completed` vs. `failed`).
  - `connectionDurationsMs` (`min`, `avg`, `max`, `count`).

### Coturn Logging
- `turnserver.conf` sets `log-file=stdout` and `simple-log` so Docker's logging driver handles rotation without unbounded files inside the container.
- Do **not** enable verbose packet/hex dumps (`Verbose` / `-V`) in production logs; rotate container logs via Docker `json-file` `max-size` / `max-file` options in daemon/compose config.

---

## 7. Rollback Instructions

### Scenario A: Bad `turnserver.conf` or `coturn` upgrade regression
1. Restore the previous known-good `deploy/coturn/turnserver.conf` and/or image tag in `deploy/coturn/docker-compose.yml`.
2. Recreate the container:
   ```sh
   cd deploy/coturn
   docker compose up -d --force-recreate
   ```
3. Confirm `coturn` is listening on `3478/udp`, `3478/tcp`, and `5349/tcp` in `docker compose logs coturn`.

### Scenario B: Secret rotation rollback
1. Ensure **both** `<OLD_SECRET>` and `<NEW_SECRET>` are present in `deploy/coturn/turnserver.conf` and reload `coturn` (`SIGHUP`).
2. Revert `PULSE_TURN_SHARED_SECRET` on the Pulse Arena server back to `<OLD_SECRET>` and restart the server.
3. After 15 minutes (`TTL + stale-nonce`), remove `<NEW_SECRET>` from `turnserver.conf` and reload `coturn`.

### Scenario C: Emergency TURN bypass (internal LAN / WebSocket fallback only)
If the external TURN host is unreachable and LAN/WebSocket fallback is acceptable temporarily:
1. Unset `PULSE_TURN_URLS` and `PULSE_TURN_SHARED_SECRET` in the Pulse Arena environment and restart the server (`TurnCredentialService` falls back to `PULSE_STUN_URLS` only).
2. Clients that cannot establish direct `host`/`srflx` WebRTC paths will fall back to `websocket` transport if included in `supportedTransports`.
3. Restore `PULSE_TURN_URLS` and `PULSE_TURN_SHARED_SECRET` once the TURN host is healthy.
