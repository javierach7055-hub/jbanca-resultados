import fs from 'node:fs';
import path from 'node:path';

const LOTTERY_SOURCES = [
  // 9 loterías originales (LoteriaDeHoy) - INTACTAS
  { id: 'lotto_activo', source: 'loteriadehoy', slug: 'lottoactivo' },
  { id: 'la_granjita', source: 'loteriadehoy', slug: 'lagranjita' },
  { id: 'guacharo_activo', source: 'loteriadehoy', slug: 'guacharoactivo' },
  { id: 'guacharito_millonario', source: 'loteriadehoy', slug: 'elguacharitomillonario' },
  { id: 'selva_plus', source: 'loteriadehoy', slug: 'selvaplus' },
  { id: 'lotto_internacional', source: 'loteriadehoy', slug: 'lottoactivordint' },
  { id: 'lotto_rd', source: 'loteriadehoy', slug: 'lottoactivordominicana' },
  { id: 'chance_animalitos', source: 'loteriadehoy', slug: 'chanceconanimalitos' },
  { id: 'ruleta_activa', source: 'loteriadehoy', slug: 'ruletaactiva' },

  // 2 loterías en LoteriaDeHoy (granja_millonaria siempre completa desde granjamillonaria.com/hoy)
  { id: 'loto_chaima', source: 'loteriadehoy', slug: 'lotochaima' },
  {
    id: 'granja_millonaria',
    source: 'loteriadehoy',
    slug: 'granjamillionaria',
    fallbackUrl: 'https://granjamillonaria.com/hoy',
    mergeFallback: true
  },

  // 3 loterías en LottoResultados (el_granjazo siempre completa desde granjamillonaria.com/hoy)
  { id: 'condor_gana', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/condor-gana' },
  { id: 'tropi_gana', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/tropi-gana' },
  {
    id: 'el_granjazo',
    source: 'lottoresultados',
    url: 'https://www.lottoresultados.com/resultados/animalitos/el-granjazo-granja-millonaria',
    fallbackUrl: 'https://granjamillonaria.com/hoy',
    mergeFallback: true
  },

  // 1 lotería de frutas en TuAzar - INTACTA
  { id: 'fruita_gana', source: 'tuazar_frutas', url: 'https://resultados.tuazar.com/loteria/frutas/resultados' }
];

function getCaracasDateTime() {
  const ve = new Date(Date.now() - 4 * 60 * 60 * 1000);
  const y = ve.getUTCFullYear();
  const m = String(ve.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ve.getUTCDate()).padStart(2, '0');
  const hh = String(ve.getUTCHours()).padStart(2, '0');
  const mm = String(ve.getUTCMinutes()).padStart(2, '0');
  return {
    date: `${y}-${m}-${d}`,
    shortDateVE: `${d}/${m}/${String(y).slice(-2)}`,
    time: `${hh}:${mm}`
  };
}

function normalizeAnimalNum(rawNum, lotteryId = '') {
  const upper = String(rawNum || '').trim().toUpperCase();
  if (lotteryId === 'granja_millonaria') {
    const n = parseInt(upper, 10);
    if (!Number.isFinite(n) || n < 1 || n > 38) return null;
    return String(n).padStart(2, '0');
  }
  if (lotteryId === 'el_granjazo') {
    const n = parseInt(upper, 10);
    if (!Number.isFinite(n) || n < 1 || n > 76) return null;
    return String(n).padStart(2, '0');
  }
  if (upper === '0' || upper === '00' || upper === '0A' || upper === '0B') return upper;
  return upper.length === 1 ? upper.padStart(2, '0') : upper;
}

function extractTime24(rawLine) {
  const clean = String(rawLine || '').replace(/^#+\s*/, '').trim().toUpperCase();
  const match = clean.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/);
  if (!match) return null;
  const [, rawH, rawMin, meridiem] = match;
  const min = rawMin || '00';
  let hour = parseInt(rawH, 10);
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${min}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchHtmlDirect(targetUrl) {
  const res = await fetch(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'es-VE,es;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache'
    }
  });
  if (!res.ok) {
    console.warn(`HTTP ${res.status} directo en ${targetUrl}`);
    return '';
  }
  return await res.text();
}

async function fetchJinaRaw(targetUrl, extraHeaders = {}) {
  const jinaUrl = `https://r.jina.ai/${targetUrl}`;
  const res = await fetch(jinaUrl, {
    headers: {
      'Accept': 'text/plain',
      'X-No-Cache': 'true',
      ...extraHeaders
    }
  });
  if (!res.ok) {
    console.warn(`HTTP ${res.status} en Jina para ${targetUrl}`);
    return '';
  }
  return await res.text();
}

// Parser HTML directo y Jina para granjamillonaria.com/hoy (basado en la estructura DOM real)
async function fetchFromGranjaMillonariaHoy(lotteryId, fallbackUrl, shortDateVE) {
  const foundMap = new Map();

  // 1) Lectura directa del HTML / payload Next.js de granjamillonaria.com/hoy
  const html = await fetchHtmlDirect(fallbackUrl);
  if (html) {
    // Buscamos tarjetas <li> con <img alt="18 Burro" ...> y <p class="...hora">01:30 PM</p>
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch;
    while ((liMatch = liRegex.exec(html)) !== null) {
      const liHtml = liMatch[1];
      if (liHtml.includes('Pendiente') || liHtml.includes('00:00 AM')) continue;

      const altMatch = liHtml.match(/alt=["'](\d{1,2})\s+([^"']+)["']/i);
      const timeMatch = liHtml.match(/(\d{1,2}:\d{2}\s*(?:AM|PM))/i);
      if (!altMatch || !timeMatch) continue;

      const drawTime = extractTime24(timeMatch[1]);
      if (!drawTime) continue;

      const isGranjazo = liHtml.includes('granjazo') || drawTime.endsWith(':30');
      const detectedId = isGranjazo ? 'el_granjazo' : 'granja_millonaria';
      if (detectedId !== lotteryId) continue;

      const normalized = normalizeAnimalNum(altMatch[1], lotteryId);
      if (normalized !== null) {
        foundMap.set(drawTime, {
          lotteryId,
          drawTime,
          animalNum: normalized,
          animalName: altMatch[2].trim()
        });
      }
    }

    // También revisamos los scripts __next_f.push de Next.js si vienen embebidos en el HTML
    if (foundMap.size === 0) {
      const nextRegex = /"(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ\s]{2,25})"[^}]{0,250}?"(\d{1,2}:\d{2}\s*(?:AM|PM))"/gi;
      let nm;
      while ((nm = nextRegex.exec(html)) !== null) {
        const drawTime = extractTime24(nm[3]);
        if (!drawTime) continue;
        const detectedId = drawTime.endsWith(':30') ? 'el_granjazo' : 'granja_millonaria';
        if (detectedId !== lotteryId) continue;
        const normalized = normalizeAnimalNum(nm[1], lotteryId);
        if (normalized !== null && !foundMap.has(drawTime)) {
          foundMap.set(drawTime, {
            lotteryId,
            drawTime,
            animalNum: normalized,
            animalName: nm[2].trim()
          });
        }
      }
    }
  }

  // 2) Si en HTML directo faltan horas, pedimos a Jina esperando los elementos .PH2eXa_hora
  if (foundMap.size <= 4) {
    const fbText = await fetchJinaRaw(fallbackUrl, {
      'X-Wait-For-Selector': 'img[alt*=" "]',
      'X-Timeout': '20'
    });

    if (fbText && (!fbText.includes('00:00 AM Nro: 00000') || fbText.includes(shortDateVE))) {
      const dateIdx = fbText.lastIndexOf(shortDateVE);
      const relevantText = dateIdx !== -1 ? fbText.slice(dateIdx) : fbText;

      const lines = relevantText
        .split('\n')
        .map((l) => l.replace(/^#+\s*/, '').trim())
        .filter((l) => l.length > 0 && l !== '-');

      let section = null;
      for (const line of lines) {
        if (line.includes('![GM Animalitos]')) {
          section = 'granja_millonaria';
          continue;
        }
        if (line.includes('![GM Granjazo]')) {
          section = 'el_granjazo';
          continue;
        }
        if (line.includes('Pendiente') || line.includes('00:00 AM') || line.includes('PRÓXIMO')) continue;

        const match = line.match(/!\[(\d{1,2})\s+([^\]]+)\]\([^)]+\)\s*(\d{1,2}:\d{2}\s*(?:AM|PM))/i);
        if (!match) continue;

        const [, rawNum, rawName, rawTime] = match;
        const drawTime = extractTime24(rawTime);
        if (!drawTime) continue;

        const detectedId = section || (drawTime.endsWith(':30') ? 'el_granjazo' : 'granja_millonaria');
        if (detectedId !== lotteryId) continue;

        const normalized = normalizeAnimalNum(rawNum, lotteryId);
        if (normalized !== null) {
          foundMap.set(drawTime, {
            lotteryId,
            drawTime,
            animalNum: normalized,
            animalName: rawName.trim()
          });
        }
      }
    }
  }

  // 3) Respaldo adicional en resultados365.com si aún faltan sorteos
  if (foundMap.size <= 4) {
    let r365 = await fetchHtmlDirect('https://resultados365.com/');
    if (!r365) r365 = await fetchJinaRaw('https://resultados365.com/');
    if (r365) {
      const plain = r365
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');

      const blockRegex = lotteryId === 'granja_millonaria'
        ? /Granja Millonaria Resultados de Hoy([\s\S]{1,1500}?)(?:Lotto Activo|El Granjazo|Resultados de|$)/i
        : /El Granjazo Resultados de Hoy([\s\S]{1,1500}?)(?:Granja Millonaria Resultados|Lotto Activo|Resultados de|$)/i;

      const block = plain.match(blockRegex);
      if (block) {
        const itemRegex = /(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ]+)\s+(\d{1,2}(?::\d{2})?\s*(?:Am|Pm|AM|PM))/g;
        let m;
        while ((m = itemRegex.exec(block[1])) !== null) {
          const drawTime = extractTime24(m[3]);
          const normalized = normalizeAnimalNum(m[1], lotteryId);
          if (drawTime && normalized !== null && !foundMap.has(drawTime)) {
            foundMap.set(drawTime, {
              lotteryId,
              drawTime,
              animalNum: normalized,
              animalName: m[2].trim()
            });
          }
        }
      }
    }
  }

  console.log(`[Oficial ${lotteryId}] encontrados: ${foundMap.size}`);
  return Array.from(foundMap.values());
}

// Parser 1: LoteriaDeHoy (combina con granjamillonaria.com/hoy cuando mergeFallback es true)
async function fetchFromLoteriaDeHoy(lotteryId, slug, dateStr, fallbackUrl = '', shortDateVE = '', mergeFallback = false) {
  const targetUrl = `https://loteriadehoy.com/animalito/${slug}/resultados/${dateStr}/`;
  let text = await fetchJinaRaw(targetUrl);

  if (!text) {
    await sleep(1000);
    text = await fetchJinaRaw(`https://loteriadehoy.com/animalito/${slug}/resultados/`);
  }

  const foundMap = new Map();
  if (text) {
    const lines = text
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .filter((l) => l.length > 0 && l !== '-');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('Quieres hacer publicidad')) break;

      const animalMatch = line.match(/^(00|0A|0B|[0-9]{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ0-9\s]+)$/);
      if (!animalMatch) continue;

      let drawTime = null;
      for (let offset = 1; offset <= 3; offset++) {
        const parsedTime = extractTime24(lines[i + offset] || '');
        if (parsedTime) {
          drawTime = parsedTime;
          break;
        }
      }

      const normalized = normalizeAnimalNum(animalMatch[1], lotteryId);
      if (drawTime && normalized !== null) {
        foundMap.set(drawTime, {
          lotteryId,
          drawTime,
          animalNum: normalized,
          animalName: animalMatch[2].trim()
        });
      }
    }
  }

  if (fallbackUrl && (foundMap.size === 0 || mergeFallback)) {
    const fbItems = await fetchFromGranjaMillonariaHoy(lotteryId, fallbackUrl, shortDateVE);
    for (const item of fbItems) {
      foundMap.set(item.drawTime, item);
    }
  }

  return Array.from(foundMap.values());
}

// Parser 2: LottoResultados (combina con granjamillonaria.com/hoy cuando mergeFallback es true)
async function fetchFromLottoResultados(lotteryId, targetUrl, dateStr, fallbackUrl = '', shortDateVE = '', mergeFallback = false) {
  let content = await fetchHtmlDirect(targetUrl);
  if (!content) {
    await sleep(2000);
    content = await fetchJinaRaw(targetUrl);
  }

  const foundMap = new Map();

  if (content) {
    const altRegex = new RegExp(
      `Resultado\\s+(00|0A|0B|[0-9]{1,2})\\s+([A-Za-zÁÉÍÓÚáéíóúÑñ\\s]+?)\\s+de\\s+.+?\\s+el\\s+${dateStr}\\s+a\\s+las\\s+(\\d{1,2}:\\d{2})`,
      'gi'
    );
    let altMatch;
    while ((altMatch = altRegex.exec(content)) !== null) {
      const [, rawNum, rawName, rawTime] = altMatch;
      const [hh, mm] = rawTime.split(':');
      const drawTime = `${hh.padStart(2, '0')}:${mm}`;
      const normalized = normalizeAnimalNum(rawNum, lotteryId);
      if (normalized !== null) {
        foundMap.set(drawTime, {
          lotteryId,
          drawTime,
          animalNum: normalized,
          animalName: rawName.trim()
        });
      }
    }

    const plainText = content
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n');

    const lines = plainText
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .filter((l) => l.length > 0 && l !== '-');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes('Resultados de Ayer') || line.includes('Resultados de la semana')) break;

      const drawTime = extractTime24(line);
      if (!drawTime || foundMap.has(drawTime)) continue;

      for (let offset = 1; offset <= 2; offset++) {
        const candidate = lines[i + offset] || '';
        const animalMatch = candidate.match(/^(00|0A|0B|[0-9]{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ\s]+)$/);
        if (animalMatch) {
          const normalized = normalizeAnimalNum(animalMatch[1], lotteryId);
          if (normalized !== null) {
            foundMap.set(drawTime, {
              lotteryId,
              drawTime,
              animalNum: normalized,
              animalName: animalMatch[2].trim()
            });
          }
          break;
        }
      }
    }
  }

  if (fallbackUrl && (foundMap.size === 0 || mergeFallback)) {
    const fbItems = await fetchFromGranjaMillonariaHoy(lotteryId, fallbackUrl, shortDateVE);
    for (const item of fbItems) {
      foundMap.set(item.drawTime, item);
    }
  }

  return Array.from(foundMap.values());
}

// Parser 3: TuAzar Frutas - INTACTO
async function fetchFromTuAzarFrutas(lotteryId, targetUrl) {
  const text = await fetchJinaRaw(targetUrl);
  if (!text) return [];

  const foundMap = new Map();
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter((l) => l.length > 0 && l !== '-');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('Operadora:')) break;

    const drawTime = extractTime24(line);
    if (!drawTime) continue;

    let fruitName = null;
    let fruitNum = null;

    for (let back = 1; back <= 5; back++) {
      const rawPrev = lines[i - back] || '';
      const imgMatch = rawPrev.match(/\/fruita_gana\/(00|[0-9]{1,2})\.png/i);
      if (imgMatch && fruitNum === null) {
        fruitNum = imgMatch[1];
        continue;
      }

      const cleanPrev = rawPrev.replace(/\*/g, '').replace(/-/g, '').trim();
      if (!cleanPrev || cleanPrev === 'Fruta' || cleanPrev === 'Fruita Gana') continue;

      if (!fruitName && /^[A-Za-zÁÉÍÓÚáéíóúÑñ\s]+$/.test(cleanPrev)) {
        fruitName = cleanPrev;
        continue;
      }
      if (fruitNum === null && /^(00|[0-9]{1,2})$/.test(cleanPrev)) {
        fruitNum = cleanPrev;
      }
    }

    const normalized = fruitNum !== null ? normalizeAnimalNum(fruitNum, lotteryId) : null;
    if (normalized !== null && fruitName) {
      foundMap.set(drawTime, {
        lotteryId,
        drawTime,
        animalNum: normalized,
        animalName: fruitName
      });
    }
  }

  return Array.from(foundMap.values());
}

async function run() {
  const { date: today, shortDateVE, time: currentTime } = getCaracasDateTime();
  fs.mkdirSync('historial', { recursive: true });

  let previous = { date: today, updatedAt: new Date().toISOString(), results: [] };

  if (fs.existsSync('resultados.json')) {
    try {
      const parsed = JSON.parse(fs.readFileSync('resultados.json', 'utf8'));
      if (parsed.date === today && Array.isArray(parsed.results)) {
        previous = parsed;
      } else if (parsed.date && parsed.date < today && Array.isArray(parsed.results) && parsed.results.length > 0) {
        const prevHistPath = path.join('historial', `${parsed.date}.json`);
        if (!fs.existsSync(prevHistPath)) {
          fs.writeFileSync(prevHistPath, JSON.stringify(parsed, null, 2), 'utf8');
        }
      }
    } catch {}
  }

  const map = new Map();
  for (const item of previous.results) {
    if (item.drawTime <= currentTime) {
      map.set(`${item.lotteryId}|${item.drawTime}`, item);
    }
  }

  for (const src of LOTTERY_SOURCES) {
    try {
      let items = [];
      if (src.source === 'loteriadehoy') {
        items = await fetchFromLoteriaDeHoy(src.id, src.slug, today, src.fallbackUrl || '', shortDateVE, Boolean(src.mergeFallback));
      } else if (src.source === 'lottoresultados') {
        items = await fetchFromLottoResultados(src.id, src.url, today, src.fallbackUrl || '', shortDateVE, Boolean(src.mergeFallback));
      } else if (src.source === 'tuazar_frutas') {
        items = await fetchFromTuAzarFrutas(src.id, src.url);
      }

      const validItems = items.filter((item) => item.drawTime <= currentTime);
      console.log(`${src.id}: ${validItems.length} resultados válidos`);
      for (const item of validItems) {
        map.set(`${item.lotteryId}|${item.drawTime}`, item);
      }
    } catch (err) {
      console.warn(`Error en ${src.id}:`, err.message);
    }
  }

  const output = {
    date: today,
    updatedAt: new Date().toISOString(),
    results: Array.from(map.values())
  };

  const serialized = JSON.stringify(output, null, 2);
  fs.writeFileSync('resultados.json', serialized, 'utf8');
  fs.writeFileSync(path.join('historial', `${today}.json`), serialized, 'utf8');
  console.log(`Guardado resultados.json y historial/${today}.json con ${output.results.length} resultados totales.`);
}

run();
