export function renderTrustSetupHtml(params: {
  lanIp: string | null;
  httpPort: number;
  httpsPort: number | null;
  roomCode: string | null;
  caFingerprint256: string | null;
  httpsReady: boolean;
}): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const safeIp = params.lanIp && !/^localhost$/i.test(params.lanIp) ? params.lanIp : '';
  const safeRoom = params.roomCode ? params.roomCode.toUpperCase() : '';
  const targetPath = safeRoom ? `/join/${safeRoom}` : '/join';
  const httpsTarget =
    params.httpsReady && params.httpsPort && safeIp
      ? `https://${safeIp}:${params.httpsPort}${targetPath}`
      : params.httpsReady && params.httpsPort
        ? `https://127.0.0.1:${params.httpsPort}${targetPath}`
        : null;
  const httpFallback = safeIp ? `http://${safeIp}:${params.httpPort}${targetPath}` : targetPath;
  const fpShort = params.caFingerprint256
    ? params.caFingerprint256.split(':').slice(0, 8).join(':')
    : 'Not generated';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#090c14" />
  <title>Pulse Arena — Phone HTTPS &amp; Gyro Setup</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 80% 10%, rgba(34,211,238,0.16), transparent 45%), #090c14;
      color: #f8fafc;
      padding: 18px 16px 36px;
    }
    .wrap { max-width: 520px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
    .card {
      background: rgba(15, 19, 32, 0.9);
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 16px;
      padding: 16px;
    }
    .kicker {
      font-size: 11px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase;
      color: #22d3ee; margin-bottom: 6px;
    }
    h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.2; }
    h2 { margin: 0 0 8px; font-size: 15px; color: #f8fafc; }
    p, li { margin: 0; color: #cbd5e1; font-size: 14px; line-height: 1.5; }
    ol { margin: 8px 0 0; padding-left: 20px; display: grid; gap: 6px; }
    .btn {
      display: block; width: 100%; text-align: center; text-decoration: none;
      font-weight: 800; font-size: 15px; padding: 14px 16px; border-radius: 12px;
      margin-top: 10px;
    }
    .btn-ca { background: #22d3ee; color: #090c14; }
    .btn-https { background: #10b981; color: #041b12; }
    .btn-http {
      background: rgba(255,255,255,0.08); color: #f8fafc;
      border: 1px solid rgba(255,255,255,0.18);
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px; word-break: break-all; color: #94a3b8;
      background: rgba(0,0,0,0.35); padding: 8px 10px; border-radius: 8px; margin-top: 8px;
    }
    strong { color: #ffffff; }
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <div class="kicker">PULSE ARENA // LOCAL TLS TRUST</div>
      <h1>Enable HTTPS for Gyro &amp; Motion</h1>
      <p>
        Mobile browsers block <strong>DeviceMotion</strong> and <strong>Gyro</strong> on plain
        <code>http://</code> LAN addresses. Trust the laptop's local Root CA once to unlock secure
        <code>https://</code> + WebSockets without warnings.
      </p>
      <div class="mono">Root CA SHA-256: ${esc(fpShort)}</div>
      <a class="btn btn-ca" href="/api/tls/ca.crt" download="pulse-arena-local-ca.crt">
        1. DOWNLOAD LOCAL CA CERT (.CRT)
      </a>
      ${
        httpsTarget
          ? `<a class="btn btn-https" href="${esc(httpsTarget)}">2. OPEN HTTPS CONTROLLER${safeRoom ? ` (${esc(safeRoom)})` : ''} →</a>`
          : ''
      }
      <a class="btn btn-http" href="${esc(httpFallback)}">
        CONTINUE OVER HTTP (TOUCH ONLY, NO GYRO)
      </a>
    </section>

    <section class="card">
      <h2>iPhone / iPad (iOS Safari) — Required for WSS &amp; Gyro</h2>
      <ol>
        <li>Tap <strong>Download Local CA Cert</strong> above and choose <strong>Allow</strong>.</li>
        <li>Open <strong>Settings → General → VPN &amp; Device Management</strong> and tap <strong>Pulse Arena Local Root CA → Install</strong>.</li>
        <li>Open <strong>Settings → General → About → Certificate Trust Settings</strong> and turn ON <strong>Pulse Arena Local Root CA</strong>.</li>
        <li>Return here and tap <strong>Open HTTPS Controller</strong>.</li>
      </ol>
    </section>

    <section class="card">
      <h2>Android (Chrome / Edge)</h2>
      <ol>
        <li>Quick option: tap <strong>Open HTTPS Controller</strong> → <strong>Advanced</strong> → <strong>Proceed anyway</strong> (Gyro works right away).</li>
        <li>Warning-free option: tap <strong>Download Local CA Cert</strong> above, then open Android <strong>Settings → Security &amp; privacy → More security settings → Encryption &amp; credentials → Install a certificate → CA certificate</strong>.</li>
      </ol>
    </section>
  </main>
</body>
</html>`;
}
