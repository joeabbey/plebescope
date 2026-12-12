// Leave local API, authentication, private uploads and all unrelated
// requests untouched. Only survey downloads use the retry policy. The HTTP cache stays in charge.
import { fetchSurvey, isSurveyResource } from './atlas-network.js';

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const { request, clientId } = event;
  if (request.method !== 'GET' || !clientId || !isSurveyResource(request.url)) return;
  event.respondWith((async () => {
    const client = await self.clients.get(clientId);
    const notify = (state, code) => client?.postMessage({ type: 'atlas-load', state, code });
    notify('start');
    try {
      const result = await fetchSurvey(request, code => notify('retry', code));
      if (result.status >= 400 && result.status !== 404) notify('failed', result.status);
      return result;
    } catch (error) {
      if (error.name !== 'AbortError') notify('failed');
      throw error;
    } finally { notify('end'); }
  })());
});
