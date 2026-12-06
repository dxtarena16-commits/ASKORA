/**
 * Askora Cloud Backend Server (Node.js + Express)
 * - Keeps your GEMINI_API_KEY 100% secure inside Cloud Environment Variables (process.env.GEMINI_API_KEY)
 * - Serves index.html AND handles all Chat, Q&A, Coding, Website/App, Vision, Photo, and Video requests via Google Gemini API.
 */

const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Serve index.html and static files from the current directory
app.use(express.static(path.join(__dirname)));

function getGeminiApiKey(req) {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    (req.headers['x-gemini-api-key'] ? String(req.headers['x-gemini-api-key']).trim() : '')
  );
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  const hasKey = Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
  res.json({
    status: 'ok',
    service: 'Askora Gemini Cloud Server',
    geminiKeyConfigured: hasKey
  });
});

// 1. Unified Chat, Q&A, Coding & Multimodal Vision Endpoint (/api/gemini-chat)
app.post('/api/gemini-chat', async (req, res) => {
  try {
    const apiKey = getGeminiApiKey(req);
    if (!apiKey) {
      return res.status(500).json({
        error: 'GEMINI_API_KEY is not set in Cloud Server Environment Variables.'
      });
    }

    const { messages, prompt, system, taskType, images, model } = req.body || {};

    // Select best Gemini model based on taskType (chat, code, vision)
    const modelsToTry = [];
    if (model && /^gemini-/i.test(model)) modelsToTry.push(model);
    if (taskType === 'code' || taskType === 'site' || taskType === 'app') {
      modelsToTry.push('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash');
    } else {
      modelsToTry.push('gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash');
    }

    const sysInstruction =
      system ||
      (taskType === 'code'
        ? 'You are Askora Cloud Coding Architect powered by Google Gemini. Provide clean, complete, production-ready code and accurate explanations.'
        : 'You are Askora, a helpful, intelligent AI assistant powered by Google Gemini. Answer the user accurately, clearly, and in the same language as the user.');

    // Build Gemini contents payload
    const contents = [];
    if (Array.isArray(messages) && messages.length > 0 && !(Array.isArray(images) && images.length > 0)) {
      const recent = messages.slice(-12);
      recent.forEach((m, idx) => {
        const role = m.role === 'assistant' || m.role === 'model' ? 'model' : 'user';
        let textVal = String(m.content || '');
        if (idx === 0 && role === 'user') {
          textVal = 'System Instructions:\n' + sysInstruction + '\n\nUser Message:\n' + textVal;
        }
        contents.push({ role, parts: [{ text: textVal }] });
      });
    } else {
      const userText =
        prompt ||
        (Array.isArray(messages) && messages.length
          ? messages[messages.length - 1].content
          : 'Hello');
      const parts = [{ text: sysInstruction + '\n\nUser Request: ' + userText }];

      if (Array.isArray(images) && images.length > 0) {
        images.forEach((imgB64) => {
          if (imgB64) {
            const cleanB64 = String(imgB64).includes(',') ? String(imgB64).split(',')[1] : String(imgB64);
            parts.push({
              inlineData: {
                mimeType: 'image/jpeg',
                data: cleanB64
              }
            });
          }
        });
      }
      contents.push({ role: 'user', parts });
    }

    let lastError = 'Gemini API request failed.';
    for (const mdl of modelsToTry) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents })
        });
        const data = await response.json();
        if (!response.ok) {
          lastError = (data && data.error && data.error.message) || `HTTP ${response.status}`;
          continue;
        }
        const parts =
          data &&
          data.candidates &&
          data.candidates[0] &&
          data.candidates[0].content &&
          data.candidates[0].content.parts;
        if (Array.isArray(parts)) {
          const answerText = parts.map((p) => p.text || '').join('\n').trim();
          if (answerText) {
            return res.json({ answer: answerText, modelUsed: mdl });
          }
        }
      } catch (err) {
        lastError = err.message;
      }
    }

    return res.status(502).json({ error: lastError });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Server error.' });
  }
});

// 2. Gemini Image Generation Endpoint (/api/gemini-image)
app.post('/api/gemini-image', async (req, res) => {
  try {
    const apiKey = getGeminiApiKey(req);
    if (!apiKey) {
      return res.status(500).json({
        error: 'GEMINI_API_KEY is not set in Cloud Server Environment Variables.'
      });
    }

    const { prompt, images } = req.body || {};
    const cleanPrompt = String(prompt || 'photorealistic high resolution masterpiece, 8k').trim();

    const imageModels = [
      'gemini-2.0-flash-exp-image-generation',
      'gemini-2.5-flash-image-preview',
      'imagen-3.0-generate-002'
    ];

    for (const mdl of imageModels) {
      try {
        if (mdl.startsWith('imagen-')) {
          const imUrl = `https://generativelanguage.googleapis.com/v1beta/models/${mdl}:predict?key=${encodeURIComponent(apiKey)}`;
          const imRes = await fetch(imUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              instances: [{ prompt: cleanPrompt + ', photorealistic, ultra-detailed, 8k' }],
              parameters: { sampleCount: 1, aspectRatio: '16:9' }
            })
          });
          if (imRes.ok) {
            const imData = await imRes.json();
            const b64 =
              imData &&
              imData.predictions &&
              imData.predictions[0] &&
              imData.predictions[0].bytesBase64Encoded;
            if (b64) {
              const mime = (imData.predictions[0] && imData.predictions[0].mimeType) || 'image/png';
              return res.json({ imageUrl: `data:${mime};base64,${b64}`, modelUsed: mdl });
            }
          }
        } else {
          const parts = [{ text: 'Generate a high-resolution photorealistic image of: ' + cleanPrompt }];
          if (Array.isArray(images) && images.length > 0 && images[0]) {
            const rawB64 = String(images[0]).includes(',') ? String(images[0]).split(',')[1] : String(images[0]);
            parts.unshift({ inlineData: { mimeType: 'image/jpeg', data: rawB64 } });
          }
          const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${mdl}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const gRes = await fetch(gUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
            })
          });
          if (gRes.ok) {
            const gData = await gRes.json();
            const cands = (gData && gData.candidates) || [];
            for (const c of cands) {
              const cParts = (c.content && c.content.parts) || [];
              for (const p of cParts) {
                const inl = p.inlineData || p.inline_data;
                if (inl && inl.data) {
                  const mime = inl.mimeType || inl.mime_type || 'image/png';
                  return res.json({ imageUrl: `data:${mime};base64,${inl.data}`, modelUsed: mdl });
                }
              }
            }
          }
        }
      } catch (e) {}
    }

    return res.status(502).json({ error: 'Gemini image generation failed or model not available on this key tier.' });
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Server error.' });
  }
});

// Serve index.html on root
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Askora Gemini Cloud Server running on port ${PORT}`);
});
