/** Reporting clients can reach only Oya's hosted receiver, without cookies or redirects. */
export function usageReporter(send: typeof fetch = fetch) {
  return {
    desktop: (id: string, signal: AbortSignal, proof?: string) => postUsage(send, 'local-mcp', { id }, signal, proof),
    server: (credential: string, version: string, browsers: number, signal: AbortSignal) =>
      postUsage(send, 'registered-server', { version, browsers }, signal, credential),
  };
}

/** Credentials stay in the authorization header and are scoped to one reporting purpose. */
async function postUsage(send: typeof fetch, path: string, body: object, signal: AbortSignal, bearer?: string) {
  const headers = { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) };
  const init = { method: 'POST', headers, body: JSON.stringify(body), signal };
  const url = 'https://oyabrowser.com/api/telemetry/' + path;
  const response = await send(url, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw Error('Reporting unavailable');
  return response.json() as Promise<{ /** A staff stop or revoked credential. */ stopped: boolean }>;
}
