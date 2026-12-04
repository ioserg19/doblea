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
    const videoUrl = typeof body?.videoUrl === 'string' ? body.videoUrl.trim() : '';
    const videoTitle = typeof body?.videoTitle === 'string' ? body.videoTitle.trim() : '';
    const videoChannel = typeof body?.videoChannel === 'string' ? body.videoChannel.trim() : '';

    if (!title || !artist) {
        return res.status(400).json({ error: 'El título y el artista son obligatorios.' });
    }

    let normalizedVideoUrl = '';
    if (videoUrl) {
        try {
            const parsedUrl = new URL(videoUrl);
            const host = parsedUrl.hostname.toLowerCase();
            let videoId = '';

            if (parsedUrl.protocol === 'https:' && host === 'youtu.be') {
                videoId = parsedUrl.pathname.split('/').filter(Boolean)[0] || '';
            } else if (
                parsedUrl.protocol === 'https:' &&
                ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host) &&
                parsedUrl.pathname === '/watch'
            ) {
                videoId = parsedUrl.searchParams.get('v') || '';
            }

            if (!/^[\w-]{11}$/.test(videoId)) {
                return res.status(400).json({ error: 'La referencia debe ser un enlace válido a un video de YouTube.' });
            }
            normalizedVideoUrl = `https://www.youtube.com/watch?v=${videoId}`;
        } catch {
            return res.status(400).json({ error: 'La referencia del video no es una URL válida.' });
        }
    }

    const prompt = [
        'Eres un asistente de arreglo musical para ensayo en vivo.',
        'Cuando se proporcione un video, analiza su audio real: escucha el bajo, el centro tonal, el modo mayor o menor y los cambios armónicos entre secciones.',
        'Determina la tonalidad a partir de las notas y cadencias audibles; comprueba que las raíces de los acordes del chart sean coherentes con ella.',
        'No deduzcas la armonía solo por el género, el título, el artista o una progresión común, y no reutilices una tonalidad fija para canciones distintas.',
        'No uses el tono inicial del formulario como evidencia ni como preferencia; no asumas G por defecto.',
        'Si no hay video o el audio no permite identificar la armonía, indica en "chart" que el resultado es una estimación y no afirmes haber verificado el audio.',
        'No transcribas, cites ni generes letras de la canción.',
        'Devuelve únicamente un JSON válido con las propiedades "tone", "bpm", "rhythm" y "chart".',
        '"tone" debe ser un tono musical en notación americana (raíz de A a G, con sostenido opcional y m para menor).',
        '"bpm" debe ser un número entero o una cadena de dígitos, por ejemplo "120".',
        '"rhythm" debe ser exactamente "Rápida" o "Lenta".',
        '"chart" debe ser una guía breve de ensayo, no una letra.',
        'Escribe las secciones en líneas propias entre corchetes, como [Intro], [Verso 1], [Coro] y [Puente].',
        'Escribe cada acorde como símbolo americano entre corchetes y añade indicaciones breves de compás o arreglo.',
        'No incluyas fragmentos cantados ni texto de la letra en "chart".',
        'Responde solo con el JSON, sin markdown ni comentarios.',
        `Canción: ${title}`,
        `Artista: ${artist}`,
        `Título del video: ${videoTitle || 'no proporcionado'}`,
        `Canal del video: ${videoChannel || 'no proporcionado'}`,
    ].join('\n');

    const input = [{ type: 'text', text: prompt }];
    if (normalizedVideoUrl) {
        input.push({ type: 'video', uri: normalizedVideoUrl });
    }

    let geminiResponse;
    try {
        geminiResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey
            },
            body: JSON.stringify({
                model: 'gemini-3.5-flash-lite',
                input,
                generation_config: {
                    temperature: 0.3,
                    thinking_level: 'high'
                },
                response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: {
                        type: 'object',
                        properties: {
                            tone: { type: 'string' },
                            bpm: { type: 'string' },
                            rhythm: { type: 'string', enum: ['Rápida', 'Lenta'] },
                            chart: { type: 'string' }
                        },
                        required: ['tone', 'bpm', 'rhythm', 'chart']
                    }
                },
                store: false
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

    const outputSteps = Array.isArray(geminiData.steps) ? geminiData.steps : [];
    const generatedText = typeof geminiData.output_text === 'string'
        ? geminiData.output_text
        : outputSteps
            .filter(step => step.type === 'model_output')
            .flatMap(step => Array.isArray(step.content) ? step.content : [])
            .filter(part => part.type === 'text' && typeof part.text === 'string')
            .map(part => part.text)
            .join('\n');
    if (!generatedText.trim()) {
        const statusMessage = geminiData.status && geminiData.status !== 'completed'
            ? `Gemini terminó con estado "${geminiData.status}".`
            : 'Gemini no devolvió contenido para la canción.';
        return res.status(502).json({ error: statusMessage });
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