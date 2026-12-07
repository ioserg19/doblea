// Vercel Serverless Function: api/youtube-search.js

const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const MAX_QUERY_LENGTH = 100;
const ALLOWED_ORIGINS = new Set(
    (process.env.YOUTUBE_ALLOWED_ORIGINS || '')
        .split(',')
        .map((origin) => normalizeOrigin(origin.trim()))
        .filter(Boolean)
);

function normalizeOrigin(value) {
    try {
        return new URL(value).origin;
    } catch (error) {
        return null;
    }
}

function getRequestOrigin(req) {
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
    const protocolHeader = req.headers['x-forwarded-proto'] || '';
    const host = hostHeader.split(',')[0].trim();
    const protocol = protocolHeader.split(',')[0].trim() ||
        (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host) ? 'http' : 'https');

    return host ? normalizeOrigin(`${protocol}://${host}`) : null;
}

function isAllowedOrigin(origin, req) {
    if (!origin) return true;
    const normalizedOrigin = normalizeOrigin(origin);
    return !!normalizedOrigin &&
        (normalizedOrigin === getRequestOrigin(req) || ALLOWED_ORIGINS.has(normalizedOrigin));
}

function formatDuration(duration) {
    const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!match) return '';
    const hours = match[1] ? `${match[1]}:` : '';
    const minutes = match[2] || '0';
    const seconds = (match[3] || '0').padStart(2, '0');
    return `${hours}${minutes}:${seconds}`;
}

module.exports = async (req, res) => {
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin, req)) {
        return res.status(403).json({ error: 'Origen no permitido.' });
    }

    res.setHeader('Vary', 'Origin');
    if (origin) {
        res.setHeader('Access-Control-Allow-Origin', normalizeOrigin(origin));
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        return res.status(405).json({ error: 'Método no permitido.' });
    }
    if (!YOUTUBE_API_KEY) {
        console.error('Falta configurar YOUTUBE_API_KEY en el entorno de Vercel.');
        return res.status(500).json({ error: 'La búsqueda de YouTube no está configurada.' });
    }

    const rawQuery = req.query && typeof req.query.q === 'string' ? req.query.q : '';
    const query = rawQuery.trim();
    if (!query) {
        return res.status(200).json({ items: [], source: 'api' });
    }
    if (query.length > MAX_QUERY_LENGTH) {
        return res.status(400).json({ error: `La búsqueda no puede superar ${MAX_QUERY_LENGTH} caracteres.` });
    }

    try {
        const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
        searchUrl.search = new URLSearchParams({
            part: 'snippet',
            q: query,
            key: YOUTUBE_API_KEY,
            maxResults: '8',
            type: 'video',
            relevanceLanguage: 'es'
        }).toString();

        const searchResponse = await fetch(searchUrl);
        const searchData = await searchResponse.json();
        if (!searchResponse.ok) {
            const reason = searchData.error && searchData.error.errors &&
                searchData.error.errors[0] && searchData.error.errors[0].reason;
            console.error('YouTube search API error:', searchResponse.status, reason || 'unknown');
            const quotaExceeded = reason === 'quotaExceeded';
            return res.status(quotaExceeded ? 429 : 502).json({
                error: quotaExceeded
                    ? 'Se agotó la cuota diaria de búsqueda de YouTube.'
                    : 'YouTube rechazó la búsqueda. Revisa la clave, sus restricciones y la cuota.'
            });
        }

        const items = Array.isArray(searchData.items)
            ? searchData.items.filter((item) => item && item.id && item.id.videoId && item.snippet)
            : [];
        const durations = {};

        if (items.length) {
            const detailsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
            detailsUrl.search = new URLSearchParams({
                part: 'contentDetails',
                id: items.map((item) => item.id.videoId).join(','),
                key: YOUTUBE_API_KEY
            }).toString();

            try {
                const detailsResponse = await fetch(detailsUrl);
                if (!detailsResponse.ok) {
                    console.warn('YouTube video details API error:', detailsResponse.status);
                } else {
                    const detailsData = await detailsResponse.json();
                    (detailsData.items || []).forEach((item) => {
                        if (item.contentDetails && item.contentDetails.duration) {
                            durations[item.id] = formatDuration(item.contentDetails.duration);
                        }
                    });
                }
            } catch (error) {
                console.warn('No se pudieron cargar las duraciones de YouTube:', error.message);
            }
        }

        const results = items.map((item) => {
            const thumbnails = item.snippet.thumbnails || {};
            const thumbnail = (thumbnails.medium || thumbnails.default || {}).url;
            return {
                id: item.id.videoId,
                url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
                title: item.snippet.title,
                channel: item.snippet.channelTitle,
                duration: durations[item.id.videoId] || '',
                thumbnail: thumbnail || `https://img.youtube.com/vi/${item.id.videoId}/mqdefault.jpg`
            };
        });

        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=300');
        return res.status(200).json({ items: results, source: 'api' });
    } catch (error) {
        console.error('No se pudo consultar YouTube Data API:', error.message);
        return res.status(502).json({ error: 'No se pudo consultar YouTube. Inténtalo de nuevo.' });
    }
};
