import fs from 'node:fs';
import path from 'node:path';

const LOTTERY_SOURCES = [
  // 9 loterías originales (LoteriaDeHoy)
  { id: 'lotto_activo', source: 'loteriadehoy', slug: 'lottoactivo' },
  { id: 'la_granjita', source: 'loteriadehoy', slug: 'lagranjita' },
  { id: 'guacharo_activo', source: 'loteriadehoy', slug: 'guacharoactivo' },
  { id: 'guacharito_millonario', source: 'loteriadehoy', slug: 'elguacharitomillonario' },
  { id: 'selva_plus', source: 'loteriadehoy', slug: 'selvaplus' },
  { id: 'lotto_internacional', source: 'loteriadehoy', slug: 'lottoactivordint' },
  { id: 'lotto_rd', source: 'loteriadehoy', slug: 'lottoactivordominicana' },
  { id: 'chance_animalitos', source: 'loteriadehoy', slug: 'chanceconanimalitos' },
  { id: 'ruleta_activa', source: 'loteriadehoy', slug: 'ruletaactiva' },

  // 2 loterías nuevas en LoteriaDeHoy (con respaldo oficial en granjamillonaria.com)
  { id: 'loto_chaima', source: 'loteriadehoy', slug: 'lotochaima' },
  {
    id: 'granja_millonaria',
    source: 'loteriadehoy',
    slug: 'granjamillionaria',
    fallbackUrl: 'https://www.granjamillonaria.com/#!/hoy'
  },

  // 3 loterías nuevas en LottoResultados
  { id: 'condor_gana', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/condor-gana' },
  { id: 'tropi_gana', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/tropi-gana' },
  { id: 'el_granjazo', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/el-granjazo-granja-millonaria' },

  // 1 lotería nueva de frutas en TuAzar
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
  if (upper === '0' || upper === '00' || upper === '0A' || upper === '0B') return upper;
  return upper.length === 1 ? upper.padStart(2, '0') : upper;
}

function extractTime24(rawLine) {
  const clean = String(rawLine || '').replace(/^#+\s*/, '').trim().toUpperCase();
  const match = clean.match(/(\d{1,2}):(\d{2})\s*(AM|PM)\b/);
  if (!match) return null;
  const [, rawH, min, meridiem] = match;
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

async function fetchJinaRaw(targetUrl) {
  const jinaUrl = `https://r.jina.ai/${targetUrl}`;
  const res = await fetch(jinaUrl, {
    headers: {
      'Accept': 'text/plain',
      'X-No-Cache': 'true'
    }
  });
  if (!res.ok) {
    console.warn(`HTTP ${res.status} en Jina para ${targetUrl}`);
    return '';
  }
  return await res.text();
}

// Parser 1: LoteriaDeHoy (con respaldo oficial en granjamillonaria.com)
async function fetchFromLoteriaDeHoy(lotteryId, slug, dateStr, fallbackUrl = '') {
  const targetUrl = `https://loteriadehoy.com/animalito/${slug}/resultados/${dateStr}/`;
  let text = await fetchJinaRaw(targetUrl);

  if (!text) {
    await sleep(1000);
    text = await fetchJinaRaw(`https://loteriadehoy.com/animalito/${slug}/resultados/`);
  }

  const found = [];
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
        found.push({
          lotteryId,
          drawTime,
          animalNum: normalized,
          animalName: animalMatch[2].trim()
        });
      }
    }
  }

  // Respaldo: página oficial granjamillonaria.com si LoteriaDeHoy devolvió 0 resultados
  if (found.length === 0 && fallbackUrl) {
    const fbText = await fetchJinaRaw(fallbackUrl);
    if (fbText) {
      const lines = fbText
        .split('\n')
        .map((l) => l.replace(/^#+\s*/, '').trim())
        .filter((l) => l.length > 0 && l !== '-');

      for (let i = 0; i < lines.length; i++) {
        const drawTime = extractTime24(lines[i]);
        if (!drawTime) continue;

        for (let offset = -2; offset <= 2; offset++) {
          if (offset === 0) continue;
          const candidate = lines[i + offset] || '';
          const m = candidate.match(/^(00|[0-9]{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ\s]+)$/);
          if (m) {
            const normalized = normalizeAnimalNum(m[1], lotteryId);
            if (normalized !== null) {
              found.push({
                lotteryId,
                drawTime,
                animalNum: normalized,
                animalName: m[2].trim()
              });
              break;
            }
          }
        }
      }
    }
  }

  return found;
}

// Parser 2: LottoResultados
async function fetchFromLottoResultados(lotteryId, targetUrl, dateStr) {
  let content = await fetchHtmlDirect(targetUrl);
  if (!content) {
    await sleep(2000);
    content = await fetchJinaRaw(targetUrl);
  }
  if (!content) return [];

  const foundMap = new Map();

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

  return Array.from(foundMap.values());
}

// Parser 3: TuAzar Frutas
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
  const { date: today, time: currentTime } = getCaracasDateTime();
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
        items = await fetchFromLoteriaDeHoy(src.id, src.slug, today, src.fallbackUrl || '');
      } else if (src.source === 'lottoresultados') {
        items = await fetchFromLottoResultados(src.id, src.url, today);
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
