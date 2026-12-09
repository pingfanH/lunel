import { NativeModules } from 'react-native';
import type { PocketSession } from './pocket-api';
import { listenForBrowserProxy, type BrowserProxy } from './proxyServer';

type NativeWebSocket = new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => WebSocket;

let pendingOverride: Promise<void> = Promise.resolve();

export function setBrowserProxy(port: number): Promise<void> {
  const request = pendingOverride.then(async () => {
    const native = NativeModules.LunelBrowserProxy;
    if (!native) throw new Error('Android WebView proxy is unavailable');
    await native.setPort(port);
  });
  pendingOverride = request.catch(() => {});
  return request;
}

export function startPocketBrowserProxy(session: PocketSession): Promise<BrowserProxy> {
  const endpoint = session.origin.replace(/^http/i, 'ws') + '/api/mobile/browser-tunnel';
  const headers = { Authorization: 'Bearer ' + session.token, 'X-Pocket-Client': 'lunel-android' };

  return listenForBrowserProxy(socket => {
    const ws = new (WebSocket as unknown as NativeWebSocket)(endpoint, [], { headers });
    ws.binaryType = 'arraybuffer';

    const handshakeTimer = setTimeout(() => socket.destroy(), 12_000);
    const close = () => {
      clearTimeout(handshakeTimer);
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close();
    };
    socket.once('close', close);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(120_000, () => socket.destroy());
    socket.on('data', data => {
      if (ws.readyState !== ws.OPEN) return;
      if (typeof data === 'string' || ws.bufferedAmount > 512 * 1024) return socket.destroy();
      for (let offset = 0; offset < data.length; offset += 64 * 1024) {
        ws.send(data.subarray(offset, offset + 64 * 1024));
      }
    });
    ws.onopen = () => {
      clearTimeout(handshakeTimer);
      socket.resume();
    };
    ws.onmessage = event => {
      if (!(event.data instanceof ArrayBuffer)) return socket.destroy();
      socket.write(new Uint8Array(event.data));
    };
    ws.onerror = () => socket.destroy();
    ws.onclose = () => socket.end();
  });
}

export function resolveBrowserAddress(input: string): string {
  if (/^https?:\/\//i.test(input)) return input;
  const local = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|\[[\da-f:]+\])(?=[:/?#]|$)/i;
  if (local.test(input) && !/\s/.test(input)) return 'http://' + input;
  if (!/\s/.test(input) && /^[\w-]+(?:\.[\w-]+)+(?=[:/?#]|$)/.test(input)) return 'https://' + input;
  return 'https://www.google.com/search?q=' + encodeURIComponent(input);
}
