// seo-agent-dogs.mjs
// Node 18+
// Ejecuta: node seo-agent-dogs.mjs

import "dotenv/config";
import fs from "fs/promises";
import path from "path";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1";

const WP_BASE_URL = process.env.WP_BASE_URL;
const WP_USER = process.env.WP_USER;
const WP_APP_PASSWORD = process.env.WP_APP_PASSWORD;
const WP_POST_STATUS = process.env.WP_POST_STATUS || "draft";

if (!OPENAI_API_KEY) {
  console.error("Falta OPENAI_API_KEY en .env");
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

// -------------------- Helpers --------------------

function basicAuthHeader(user, appPassword) {
  const token = Buffer.from(`${user}:${appPassword}`).toString("base64");
  return `Basic ${token}`;
}

function slugify(str) {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
}

function bestEffortJsonTrim(text) {
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return text;
  return text.slice(first, last + 1);
}

async function safeReadJson(res, label) {
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();

  console.log(`\n[${label}] status=${res.status}`);
  console.log(`[${label}] content-type=${contentType}`);
  console.log(`[${label}] body preview=${text.slice(0, 300)}\n`);

  if (!contentType.includes("application/json")) {
    throw new Error(`${label} no devolvió JSON. Mira el body preview de arriba.`);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} devolvió JSON inválido.`);
  }
}

function extractTextFromResponses(apiJson) {
  const output = apiJson?.output;
  if (Array.isArray(output)) {
    let acc = "";
    for (const item of output) {
      const content = item?.content;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c?.type === "output_text" && typeof c?.text === "string") {
            acc += c.text;
          }
        }
      }
    }
    if (acc.trim()) return acc.trim();
  }

  if (typeof apiJson?.output_text === "string") {
    return apiJson.output_text.trim();
  }

  throw new Error("No pude extraer texto de la respuesta de OpenAI.");
}

// -------------------- OpenAI --------------------

async function openaiGenerateArticle({ keyword, siteName = "Tu Blog de Perros" }) {
  const prompt = `
Eres un redactor SEO experto en perros. Devuelve SOLO un JSON válido (sin markdown).
Idioma: español de España, tono claro y cercano.

Objetivo:
Crear un artículo SEO para la keyword principal.

Keyword principal: "${keyword}"

Reglas:
- 1200 a 1800 palabras.
- No inventes estudios ni cifras. Si falta evidencia, usa lenguaje prudente.
- Incluye: title_seo, meta_description, slug, excerpt, html.
- Contenido en HTML válido para WordPress: usa <h2>, <h3>, <p>, <ul>, <li>, <table>.
- Incluye una tabla útil.
- Incluye una sección "Cuándo consultar con un veterinario".
- Añade 6-8 FAQs al final.
- Añade 3 sugerencias de enlaces internos como placeholders: [Enlace interno: ...]
- Nada de recomendaciones peligrosas.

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
      max_output_tokens: 2200
    })
  });

  const data = await safeReadJson(res, "OpenAI");

  if (!res.ok) {
    throw new Error(`OpenAI error ${res.status}: ${JSON.stringify(data)}`);
  }

  const outText = extractTextFromResponses(data);

  let parsed;
  try {
    parsed = JSON.parse(outText);
  } catch {
    const trimmed = bestEffortJsonTrim(outText);
    parsed = JSON.parse(trimmed);
  }

  if (!parsed.slug || typeof parsed.slug !== "string") parsed.slug = slugify(keyword);
  if (!parsed.title_seo) parsed.title_seo = keyword;
  if (!parsed.meta_description) {
    parsed.meta_description = `Guía clara sobre ${keyword}. Causas comunes, señales y qué hacer.`;
  }
  if (!parsed.excerpt) {
    parsed.excerpt = `Guía práctica sobre ${keyword}.`;
  }
  if (!parsed.html || typeof parsed.html !== "string") {
    throw new Error("El modelo no devolvió un campo html válido.");
  }

  return parsed;
}

// -------------------- WordPress --------------------

async function wpCreatePost({ title, html, slug, excerpt }) {
  if (!WP_BASE_URL || !WP_USER || !WP_APP_PASSWORD) {
    throw new Error("Faltan variables de WordPress en .env");
  }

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

  const data = await safeReadJson(res, "WordPress");

  if (!res.ok) {
    throw new Error(`WP error ${res.status}: ${JSON.stringify(data)}`);
  }

  return data;
}

// -------------------- Fallback local --------------------

async function saveArticleLocally({ title, slug, excerpt, html, metaDescription }) {
  const dir = path.join(process.cwd(), "articulos");
  await fs.mkdir(dir, { recursive: true });

  const finalSlug = slug || slugify(title);

  const content = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(metaDescription || excerpt || "")}">
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p><strong>Slug:</strong> ${escapeHtml(finalSlug)}</p>
  <p><strong>Excerpt:</strong> ${escapeHtml(excerpt || "")}</p>
  <hr>
  ${html}
</body>
</html>`;

  const filePath = path.join(dir, `${finalSlug}.html`);
  await fs.writeFile(filePath, content, "utf8");
  return filePath;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// -------------------- Main --------------------

async function run() {
  const HOW_MANY = 5;

  for (let i = 0; i < Math.min(HOW_MANY, keywords.length); i++) {
    const kw = keywords[i];
    console.log(`\n=== (${i + 1}/${HOW_MANY}) Generando: ${kw}`);

    const article = await openaiGenerateArticle({
      keyword: kw,
      siteName: "Guía Canina"
    });

    console.log(`Título: ${article.title_seo}`);
    console.log(`Slug: ${article.slug}`);

    try {
      const wpPost = await wpCreatePost({
        title: article.title_seo,
        html: article.html,
        slug: article.slug,
        excerpt: article.excerpt
      });

      console.log(`✅ Publicado en WP (status=${wpPost.status}) ID=${wpPost.id}`);
      console.log(`URL: ${wpPost.link}`);
    } catch (wpError) {
      console.error(`⚠️ Falló WordPress: ${wpError.message}`);
      const savedPath = await saveArticleLocally({
        title: article.title_seo,
        slug: article.slug,
        excerpt: article.excerpt,
        html: article.html,
        metaDescription: article.meta_description
      });
      console.log(`✅ Guardado en local: ${savedPath}`);
    }
  }

  console.log("\nHecho.");
}

run().catch((e) => {
  console.error("Fallo:", e.message);
  process.exit(1);
});