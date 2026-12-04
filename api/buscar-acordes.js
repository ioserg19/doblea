export default async function handler(req, res) {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Método no permitido. Usa POST.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return res.status(500).json({
            error: 'Falta configurar GEMINI_API_KEY en las variables de entorno de Vercel.'
        });
    }

    let body = req.body;
    if (typeof body === 'string') {
        try {
            body = JSON.parse(body);
        } catch {
            return res.status(400).json({ error: 'El cuerpo de la petición debe ser JSON válido.' });
        }
    }

    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const artist = typeof body?.artist === 'string' ? body.artist.trim() : '';
    const tone = typeof body?.tone === 'string' ? body.tone.trim() : '';
    const lyrics = typeof body?.lyrics === 'string' ? body.lyrics.trim() : '';

    if (!title || !artist) {
        return res.status(400).json({ error: 'El título y el artista son obligatorios.' });
    }
    if (!lyrics) {
        return res.status(400).json({ error: 'Pega la letra que quieres armonizar antes de buscar acordes.' });
    }

    const prompt = [
        'Sugiere una armonización para la letra proporcionada.',
        'Devuelve únicamente un JSON válido con las propiedades "tone", "bpm", "rhythm" y "lyrics".',
        '"tone" debe ser un tono musical, por ejemplo "G" o "Am".',
        '"bpm" debe ser un número o una cadena numérica.',
        '"rhythm" debe ser exactamente "Rápida" o "Lenta".',
        'En "lyrics", conserva exactamente el texto y las palabras de la letra proporcionada.',
        'No completes, inventes, sustituyas ni elimines ninguna línea de la letra.',
        'Añade encabezados de sección como [Intro], [Verso 1], [Coro] o [Puente] solo si corresponden al texto proporcionado.',
        'Escribe los acordes con notación americana entre corchetes, justo antes del cambio armónico.',
        'No incluyas markdown ni texto fuera del JSON.',
        `Título: ${title}`,
        `Artista: ${artist}`,
        `Tono preferido: ${tone || 'sugerir uno apropiado'}`,
        'Letra proporcionada:',
        lyrics
    ].join('\n');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    let geminiResponse;
    try {
        geminiResponse = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0.3,
                    responseMimeType: 'application/json'
                }
            })
        });
    } catch (error) {
        console.error('Error de conexión con Gemini:', error);
        return res.status(502).json({ error: 'No se pudo conectar con Gemini. Inténtalo de nuevo.' });
    }

    let geminiData;
    try {
        geminiData = await geminiResponse.json();
    } catch (error) {
        console.error('Respuesta JSON inválida de Gemini:', error);
        return res.status(502).json({ error: 'Gemini devolvió una respuesta inválida.' });
    }

    if (!geminiResponse.ok) {
        const upstreamMessage = geminiData?.error?.message;
        console.error('Gemini respondió con error:', geminiResponse.status, upstreamMessage);
        return res.status(502).json({
            error: upstreamMessage
                ? `Gemini no pudo procesar la solicitud: ${upstreamMessage}`
                : `Gemini respondió con el estado ${geminiResponse.status}.`
        });
    }

    const generatedText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof generatedText !== 'string' || !generatedText.trim()) {
        return res.status(502).json({ error: 'Gemini no devolvió contenido para la canción.' });
    }

    let result;
    try {
        const jsonText = generatedText.trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/, '');
        result = JSON.parse(jsonText);
    } catch (error) {
        console.error('No se pudo interpretar el JSON de Gemini:', error);
        return res.status(502).json({ error: 'Gemini devolvió un JSON inválido. Inténtalo de nuevo.' });
    }

    const bpm = typeof result.bpm === 'number' || typeof result.bpm === 'string'
        ? String(result.bpm).trim()
        : '';
    if (
        typeof result.tone !== 'string' ||
        !bpm ||
        !/^\d+(?:\.\d+)?$/.test(bpm) ||
        !['Rápida', 'Lenta'].includes(result.rhythm) ||
        typeof result.lyrics !== 'string' ||
        !result.lyrics.trim()
    ) {
        return res.status(502).json({ error: 'Gemini devolvió datos incompletos o con formato inválido.' });
    }

    return res.status(200).json({
        tone: result.tone.trim(),
        bpm,
        rhythm: result.rhythm,
        lyrics: result.lyrics
    });
}
