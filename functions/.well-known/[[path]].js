// No OAuth here: the MCP endpoint is authorized by the secret token in its URL.
// Answer discovery probes with a real 404 instead of the page's HTML.
export const onRequest = () => new Response('Not found', {status: 404});
