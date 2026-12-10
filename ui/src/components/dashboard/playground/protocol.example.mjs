/** Read the version of this Oya browser through its external CDP gateway. */
export async function readProtocol(session, signal, apiOrigin) {
  signal.throwIfAborted();
  if (!session.cdpUrl) throw new Error('This browser did not provide a CDP connection.');
  const ticket = new URL(session.cdpUrl);
  if (ticket.pathname !== '/connect' || ticket.searchParams.get('browser') !== session.id)
    throw new Error('The CDP ticket does not match this browser.');
  const endpoint = new URL('/connect', apiOrigin);
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  endpoint.search = ticket.search;
  const socket = new WebSocket(endpoint);
  return new Promise((resolve, reject) => {
    /** Release the connection and its listeners once a reply or failure arrives. */
    function finish(error, value) {
      signal.removeEventListener('abort', cancel);
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      if (error) reject(error);
      else resolve(value);
    }
    /** Cancellation always closes the connection to this run. */
    const cancel = () => finish(new Error('CDP inspection was cancelled.'));
    signal.addEventListener('abort', cancel, { once: true });
    socket.onerror = socket.onclose = () => finish(new Error('Could not connect to the Oya CDP gateway.'));
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
    socket.onmessage = ({ data }) => {
      try {
        const { id, result } = JSON.parse(data);
        if (id !== 1) return;
        if (typeof result?.product !== 'string' || typeof result.protocolVersion !== 'string') throw Error();
        finish(null, { product: result.product, protocolVersion: result.protocolVersion });
      } catch {
        finish(new Error('The CDP gateway did not return a browser version.'));
      }
    };
  });
}
