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

    if (!title || !artist) {
        return res.status(400).json({ error: 'El título y el artista son obligatorios.' });
    }

    const prompt = [
        'Eres un asistente de arreglo y progresión armónica para ensayo en vivo.',
        'Sugiere una guía musical original basándote en los metadatos de la canción, sin recuperar ni reconstruir su letra.',
        'No transcribas, cites ni inventes líneas cantadas que puedan pertenecer a la canción.',
        'Devuelve únicamente un JSON válido con las propiedades "tone", "bpm", "rhythm" y "chart".',
        '"tone" debe ser un tono musical, por ejemplo "G" o "Am".',
        '"bpm" debe ser un número entero o una cadena de dígitos.',
        '"rhythm" debe ser exactamente "Rápida" o "Lenta".',
        '"chart" debe ser una guía breve de ensayo, no una letra.',
        'Usa encabezados de sección en una línea propia, por ejemplo [Intro], [Verso 1], [Coro] y [Puente].',
        'Incluye acordes con notación americana entre corchetes, como [G], [C], [Em] y [D], junto a indicaciones de arreglo.',
        'Las indicaciones deben ser genéricas y breves, por ejemplo "entra batería", "sube dinámica" o "2 compases"; no incluyas fragmentos de la letra.',
        'No incluyas markdown ni texto fuera del JSON.',
        `Título de referencia: ${title}`,
        `Artista de referencia: ${artist}`,
        `Tono preferido: ${tone || 'sugerir uno apropiado'}`,
    ].join('\n');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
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
        !/^([A-G](?:#|b)?m?)$/i.test(result.tone.trim()) ||
        !bpm ||
        !/^\d+$/.test(bpm) ||
        !['Rápida', 'Lenta'].includes(result.rhythm) ||
        typeof result.chart !== 'string' ||
        !result.chart.trim()
    ) {
        return res.status(502).json({ error: 'Gemini devolvió datos incompletos o con formato inválido.' });
    }

    return res.status(200).json({
        tone: result.tone.trim(),
        bpm,
        rhythm: result.rhythm,
        chart: result.chart.trim()
    });
}
