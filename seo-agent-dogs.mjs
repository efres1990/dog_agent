// seo-agent-dogs.mjs
// Node 18+
// Ejecuta: node seo-agent-dogs.mjs

import "dotenv/config";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1";

const WP_BASE_URL = process.env.WP_BASE_URL;
const WP_USER = process.env.WP_USER;
const WP_APP_PASSWORD = process.env.WP_APP_PASSWORD;
const WP_POST_STATUS = process.env.WP_POST_STATUS || "draft";

if (!OPENAI_API_KEY || !WP_BASE_URL || !WP_USER || !WP_APP_PASSWORD) {
  console.error("Faltan variables en .env (OPENAI_API_KEY, WP_BASE_URL, WP_USER, WP_APP_PASSWORD).");
  process.exit(1);
}

const keywords = [
  "por qué mi perro me lame",
  "por qué mi perro tiembla",
  "por qué mi perro me sigue a todos lados",
  "por qué mi perro come hierba",
  "por qué mi perro ladra mucho",
  "por qué mi perro se rasca mucho",
  "por qué mi perro duerme tanto",
  "por qué mi perro aúlla",
  "por qué mi perro me muerde jugando",
  "por qué mi perro se esconde",
  "cómo educar a un cachorro",
  "cómo enseñar a un perro a sentarse",
  "cómo enseñar a un perro a no morder",
  "cómo entrenar a un cachorro en casa",
  "cómo enseñar a un perro a venir cuando lo llamas",
  "cómo evitar que un perro ladre mucho",
  "cómo enseñar a un perro a dar la pata",
  "cómo entrenar un perro adulto",
  "qué frutas pueden comer los perros",
  "qué verduras pueden comer los perros",
  "cuántas veces debe comer un perro",
  "qué comida es mala para los perros",
  "mejor comida para perros cachorros",
  "mejor comida para perros pequeños",
  "mejores juguetes para perros",
  "mejores camas para perros",
  "mejores arneses para perros",
  "mejores correas para perros",
  "cómo bañar a un perro",
  "cómo cortar las uñas a un perro"
];

// --- Helpers ---
function basicAuthHeader(user, appPassword) {
  const token = Buffer.from(`${user}:${appPassword}`).toString("base64");
  return `Basic ${token}`;
}

function slugify(str) {
  return str
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // quita acentos
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

async function openaiGenerateArticle({ keyword, siteName = "Tu Blog de Perros" }) {
  // Pedimos JSON estricto para que sea fácil de parsear.
  const prompt = `
Eres un redactor SEO experto en perros. Devuelve SOLO un JSON válido (sin markdown).
Idioma: español (España), tono claro y cercano.

Objetivo:
Crear un artículo SEO para la keyword principal.

Keyword principal: "${keyword}"

Reglas:
- 1200 a 1800 palabras.
- No inventes estudios ni cifras. Si falta evidencia, usa lenguaje condicional.
- Incluye: Title SEO (<=60), Meta description (<=155), Slug, Excerpt (<=160).
- Contenido en HTML (válido para WordPress): usa <h2>, <h3>, <p>, <ul>/<li>, <table>.
- Incluye una tabla útil (por ejemplo: señales / posibles causas / qué hacer).
- Incluye sección "Cuándo consultar con un veterinario" con enfoque prudente.
- Añade 6-8 FAQs al final (preguntas cortas + respuestas breves).
- Añade 3 sugerencias de enlaces internos como placeholders: [Enlace interno: ...]
- Nada de recomendaciones peligrosas (medicación humana, dosis, etc.).

Formato de salida EXACTO:
{
  "title_seo": "...",
  "meta_description": "...",
  "slug": "...",
  "excerpt": "...",
  "html": "..."
}

Contexto de marca:
Nombre del sitio: "${siteName}"
`;

  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      input: prompt,
      // Un margen razonable. Si quieres artículos más largos, sube esto.
      max_output_tokens: 2200
    })
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`OpenAI error ${res.status}: ${txt}`);
  }

  const data = await res.json();

  // Extraemos texto de salida de forma robusta (Responses API devuelve items).
  const outText = extractTextFromResponses(data);
  let parsed;
  try {
    parsed = JSON.parse(outText);
  } catch (e) {
    // Si el modelo devolvió algo extra, intentamos “recortar” al primer/último { }.
    const trimmed = bestEffortJsonTrim(outText);
    parsed = JSON.parse(trimmed);
  }

  // Fallbacks por si algo falta
  if (!parsed.slug || typeof parsed.slug !== "string") parsed.slug = slugify(keyword);
  if (!parsed.title_seo) parsed.title_seo = keyword;
  if (!parsed.meta_description) parsed.meta_description = `Guía clara sobre: ${keyword}. Señales, causas comunes y qué hacer.`;
  if (!parsed.excerpt) parsed.excerpt = `Guía práctica sobre: ${keyword}.`;
  if (!parsed.html || typeof parsed.html !== "string") throw new Error("El modelo no devolvió campo html válido.");

  return parsed;
}

function extractTextFromResponses(apiJson) {
  // Respuestas típicas: output: [{ content: [{ type:"output_text", text:"..." }]}]
  const output = apiJson?.output;
  if (Array.isArray(output)) {
    let acc = "";
    for (const item of output) {
      const content = item?.content;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c?.type === "output_text" && typeof c?.text === "string") acc += c.text;
        }
      }
    }
    if (acc.trim()) return acc.trim();
  }
  // Fallback: a veces hay output_text arriba
  if (typeof apiJson?.output_text === "string") return apiJson.output_text.trim();
  throw new Error("No pude extraer texto de la respuesta de OpenAI.");
}

function bestEffortJsonTrim(text) {
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return text;
  return text.slice(first, last + 1);
}

async function wpCreatePost({ title, html, slug, excerpt }) {
  const url = `${WP_BASE_URL.replace(/\/$/, "")}/wp-json/wp/v2/posts`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": basicAuthHeader(WP_USER, WP_APP_PASSWORD),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      title,
      content: html,
      slug,
      excerpt,
      status: WP_POST_STATUS
    })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(`WP error ${res.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function run() {
  // Puedes cambiar esto a 30 para publicar todo (yo recomiendo empezar con 3–5).
  const HOW_MANY = 5;

  for (let i = 0; i < Math.min(HOW_MANY, keywords.length); i++) {
    const kw = keywords[i];
    console.log(`\n=== (${i + 1}/${HOW_MANY}) Generando: ${kw}`);

    const article = await openaiGenerateArticle({ keyword: kw, siteName: "Guía Canina" });

    console.log(`Título: ${article.title_seo}`);
    console.log(`Slug: ${article.slug}`);

    const wpPost = await wpCreatePost({
      title: article.title_seo,
      html: article.html,
      slug: article.slug,
      excerpt: article.excerpt
    });

    console.log(`✅ Publicado en WP (status=${wpPost.status}) ID=${wpPost.id}`);
    console.log(`URL: ${wpPost.link}`);
  }

  console.log("\nHecho.");
}

run().catch((e) => {
  console.error("Fallo:", e.message);
  process.exit(1);
});