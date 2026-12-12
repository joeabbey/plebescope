import { surveys } from './atlas-fields.js';

const bases = Object.values(surveys).map(s => s.url + '/');
export function isSurveyResource(url) {
  return bases.some(base => url.startsWith(base)) &&
    /\/(?:properties|Moc\.fits|Norder\d+\/(?:Allsky|Dir\d+\/Npix\d+)\.(?:jpg|png|fits|webp))$/.test(url);
}

// Share one bounded retry policy between HiPS requests and JPEG previews.
// Never retry coverage holes (404), cancellations or opaque responses.
export async function fetchSurvey(request, notify, send = fetch, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await send(request);
      if (![408, 429, 500, 502, 503, 504].includes(response.status) || attempt === 2) return response;
    } catch (error) {
      if (attempt === 2 || error.name === 'AbortError' || request.signal?.aborted) throw error;
    }
    const hint = response?.headers.get('Retry-After');
    const delay = hint && (/^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now());
    if (delay > 15000) return response;
    await response?.body?.cancel();
    notify(response?.status);
    await wait(Math.max(delay || 0, (response?.status === 429 ? 2000 : 600) * 2 ** attempt + Math.random() * 300));
    request.signal?.throwIfAborted();
  }
}
